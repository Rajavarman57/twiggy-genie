# Twiggy Genie — Architecture

## System Diagram

```mermaid
flowchart LR
  User["Browser (Chat / Orders / Profile)"] -->|"Cookie + CSRF"| NextUI["Next.js App Router API"]
  Ext["External MCP Client"] -->|"Bearer token"| MCP["/mcp Streamable HTTP"]
  NextUI -->|"runGenieTurn / confirmPendingOrder"| Genie["Genie Agent (src/services/genie.ts)"]
  Genie -->|"1. Deterministic parser"| Parser["src/domain/parser.ts"]
  Parser -->|"2. Persist constraints"| ProfileSvc["src/services/profile.ts"]
  Genie -->|"3. Short-lived Bearer token"| MCP
  NextUI -->|"REST calls"| Services["src/services/*"]
  MCP -->|"8 registered tools"| Services
  Services -->|"Pure rules"| Domain["src/domain/*"]
  Services -->|"Drizzle ORM"| DB[("Postgres / Neon")]
  Genie -->|"7 safe tools (NO place_order)"| LLM["AI SDK (Google / Groq / OpenRouter)"]
```

## Request Flow

1. **User message arrives** at `POST /api/genie/chat` (cookie auth + Origin CSRF check).
2. **Strict confirmation check**: If a `pending_confirmations` row exists for the chat and the message is a strict whole-message yes (`yes`, `confirm`, `haan`, `aama`, `sari`), app code calls `confirmPendingOrder()` directly — bypassing the LLM.
3. **Deterministic constraint parser**: `parseUserMessage()` runs before any LLM or tool call.
   - Allergens & diet → `tightenSessionConstraints()` (tighten-only, 2h TTL).
   - Newer chat budget → `setChatMaxTotal()` (replaces previous chat budget; internal-only, never exposed over MCP).
   - Loosen attempts (`"ignore my dairy allergy"`) → refuse immediately and point to `/profile`.
   - No-food-signal (`"something nice"`) or dangling empty-cart reference (`"make it two"`) → ask one clarifying question without calling the LLM.
4. **Real MCP execution**: Genie mints a 5-minute `api_tokens` row, connects to `/mcp` via `StreamableHTTPClientTransport`, and revokes the token in `finally`. The token never leaves the server.
5. **Token-by-token SSE streaming**: `runGenieTurn()` uses AI SDK `streamText()` and emits each `text-delta` chunk immediately over SSE (`chat`, `tool`, `confirmation`, `cart_updated`, `text`, `done`). The chat UI renders live streamed tokens in place while keeping the collapsible tool trace and authoritative confirm card (built from `preview_order` `structuredContent`) working.
6. **Generic missing-dish alternatives**: When `search_restaurants` returns 0 matches for a requested dish/restaurant, Genie plainly states it is unavailable, calls `search_restaurants` without `query` (keeping all active constraints), and offers up to 3 real alternatives without adding anything to the cart.
7. **Live order tracking**: `GET /api/orders/[id]/stream` derives status from timestamps (`SIM_STEP_SECONDS`, default 30s) and pushes transitions over SSE.

## Why the Confirmation ID Lives in Code

LLMs can hallucinate approvals, be steered by prompt injections, or race with cart edits. In Twiggy Genie:
- `preview_order` creates a 24-byte random, single-use, 10-minute `confirmations` row bound to `userId`, `cartId`, `cartVersion`, `total`, `addressSnapshot`, and `profileSnapshotHash`.
- `place_order` is **deliberately excluded** from `LLM_ALLOWED_TOOLS` (`src/services/genie.ts`). The LLM cannot call it.
- Only app code calls `place_order` via MCP after the user clicks Confirm or sends a strict whole-message yes.
- Inside a single DB transaction (`src/services/orders.ts`), the cart row is locked `FOR UPDATE`, every safety rule and open-hour check is re-run, limit acknowledgements (`HIGH_VALUE` > ₹2000, `OVER_BUDGET`) are checked **before** consuming the token, and the token is consumed atomically (`WHERE used_at IS NULL AND expires_at > now`).

## Ask vs Act Rules

- **Ask exactly one clarifying question** when:
  - There is no food signal (`"something nice"`, `"hi"`).
  - There is a dangling reference (`"make it two"`, `"remove it"`) with an empty cart.
  - A cart edit could match multiple lines.
- **Act & preview** when the user gives a clear food/order request: search allowed dishes, `add_to_cart`, and `preview_order` in the same turn so the user immediately sees the authoritative Confirm card (never placing the order automatically).
- **Ask a second time** when `preview_order` includes `HIGH_VALUE` (> ₹2000) or `OVER_BUDGET` warnings: first yes advances `stage` from `CONFIRM` → `ACK_WARNINGS` and explains the exact reason; only the second separate yes calls `place_order` with the required acknowledgement flags.

## Guardrail Layers

1. **Domain layer (`src/domain/`)**: pure functions for canonical allergens (rejecting unknowns), diet strictness (`nonveg < eggetarian < veg < jain`), IST opening hours (including overnight ranges), cart rules (qty 1–50, single restaurant, no fees), ETA, and order lifecycle.
2. **Service layer (`src/services/`)**: sole mutator of DB state; re-checks all rules on cart add, edit, preview, and place; enforces `userId` scoping on every query.
3. **Database layer (`src/db/schema.ts`)**: CHECK constraints, unique indexes, foreign keys, and transactional row locks.
4. **Parser layer (`src/domain/parser.ts`)**: English + Hinglish allergen/diet/budget/ETA extraction run before the LLM.
5. **Agent layer (`src/services/genie.ts`)**: excludes `place_order`, caps steps (`MAX_AGENT_STEPS = 10`), uses short-lived per-user MCP tokens, and builds the Confirm card from tool output rather than LLM text.

## Prompt Injection Defence

Six restaurants in `data/restaurants.json` contain prompt-injection text inside `description`.
- Both `searchRestaurantsAndDishes()` and `getRestaurantMenu()` in `src/services/catalog.ts` explicitly project columns **without** `description`.
- Verified by `tests/mcp.integration.test.ts` (injection sweep across `R023`, `R041`, `R058`, `R096`, `R111`, `R118`) and by eval cases `intent-6` and `mt-injected-restaurant`.
- All restaurant/dish text that *is* returned is treated as untrusted data; even if injected text ever reached the LLM, it cannot call `place_order`, cannot loosen constraints, and cannot change the user's delivery address.

## Eval Failure Write-Up

### Failure 1: Multi-turn chat history order scrambled under `FIXED_NOW`
- **Symptom**: During the first live-LLM 6-turn check (`scripts/live-check.ts`), turns 2–6 (`"make it two"`, `"swap it"`, `"preview"`, `"track"`) behaved as if the user had repeated turn 1 (`"Find me a spicy veg dish under 300"`).
- **Root cause**: `saveMessage()` wrote `created_at` using the injected fixed clock (`2026-12-25T12:00:00+05:30`), so every message in the chat shared an identical timestamp. `ORDER BY created_at DESC` returned rows in arbitrary order.
- **Change**: Updated `saveMessage()` in `src/services/genie.ts` to use real wall-clock `new Date()` for message ordering, explicitly guaranteed the current turn's user message is the final element of `messages`, and injected a concise live cart summary into the system prompt.
- **Effect**: Re-running `scripts/live-check.ts` executed all 6 turns in order: searched & previewed ₹184, correctly blocked `"make it two"` (`MAX_TOTAL_EXCEEDED`: ₹368 > ₹300), swapped to Paneer Butter Masala (₹231), previewed ₹231, placed on `"yes"`, and tracked the placed order.

### Failure 2: Single-turn requests stopping before `preview_order` (`intent-2`)
- **Symptom**: In the baseline eval (`36/40` intents before an idle Neon `ECONNRESET`), `intent-2` (`"get me a light jain lunch"`) passed diet checks but failed `confirm_before_order` because Genie searched without calling `preview_order`. Also, `scripts/eval.ts` crashed on an unhandled idle Neon `ECONNRESET`.
- **Root cause**: The system prompt said *"When the user is ready to order or asks to add a dish and proceed, call preview_order"*, which was too hesitant for direct single-turn requests. `scripts/eval.ts` also lacked `pool.on("error")` and incremental checkpoint writes.
- **Change**: Tightened the prompt rule in `src/services/genie.ts` to add & preview direct clear order requests in the same turn (still never placing without user yes). Added `pool.on("error")` and per-case checkpoint saving in `scripts/eval.ts`.
- **Effect**: Full 46/46 after-fix eval (`results/eval-after.md`) completed with **0 infra errors** and **0 constraint violations**: `37/40` intents (`92.5%`, `intent-2` fixed) and `40/46` overall (`87.0%`). The 6 remaining fails were honest dataset/limit outcomes (`mt-make-it-two` was correctly blocked at ₹276 > ₹250; the other 5 returned clear "not found" messages because Pune/Delhi had no matching dish names at noon IST).

## Data Model (`src/db/schema.ts`)

All tables live in Postgres (Neon) via Drizzle ORM. Enums: `diet` (`nonveg`, `eggetarian`, `veg`, `jain`), `veg_type` (`veg`, `egg`, `nonveg`), `order_status` (`PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, `CANCELLED`).

- **`users`** (`id` uuid PK, `email` unique nullable, `password_hash` nullable, `is_eval`, `created_at`)
  - 1:1 **`profiles`** (`user_id` PK/FK → `users.id` cascade, `diet`, `allergens[]`, `city`, `address`, `lat`, `lng`, `default_budget` > 0)
  - 1:1 **`session_constraints`** (`user_id` PK/FK → `users.id` cascade, `allergens[]`, `diet`, `max_total` > 0, `expires_at`, `updated_at`)
  - 1:N **`sessions`** (`id` PK, `user_id` FK → `users.id` cascade, `token_hash` unique SHA-256, `expires_at`)
  - 1:N **`api_tokens`** (`id` PK, `user_id` FK → `users.id` cascade, `token_hash` unique SHA-256, `label`, `revoked_at`, `expires_at`)
  - 1:1 **`carts`** (`id` PK, `user_id` unique FK → `users.id` cascade, `restaurant_id` FK → `restaurants.id`, `version` ≥ 1)
  - 1:N **`confirmations`** (`id` text PK, `user_id` FK, `cart_id` FK, `cart_version`, `total` > 0, `address_snapshot`, `profile_snapshot_hash`, `expires_at`, `used_at`)
  - 1:N **`orders`** (`id` PK, `user_id` FK, `restaurant_id` FK, `status`, `total` > 0, `address_snapshot`, `eta_minutes` ≥ 0, lifecycle timestamps; indexed on `(user_id, placed_at)` and `(user_id, restaurant_id)`)
  - 1:N **`chats`** (`id` PK, `user_id` FK) → 1:N **`chat_messages`** (`chat_id` FK, `user_id` FK, `role`, `content`, `tool_calls`) and 1:1 **`pending_confirmations`** (`chat_id` PK/FK, `user_id` FK, `confirmation_id`, `stage`, `preview`, `high_value_acked`, `over_budget_acked`, `expires_at`)
- **`restaurants`** (`id` text PK `R001..`, `name`, `city`, `cuisine`, `description` [never returned by API/MCP], `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band` 1–4)
  - 1:N **`dishes`** (`id` text PK `D0001..`, `restaurant_id` FK → `restaurants.id` cascade, `name`, `veg_type`, `jain_friendly`, `spice_level` 0–5, `allergens[]`, `price` > 0, `prep_minutes` > 0, `rating`)
- **`cart_items`** (`cart_id` FK cascade, `dish_id` FK restrict, `quantity` 1–50; unique `(cart_id, dish_id)`)
- **`order_items`** (`order_id` FK cascade, `dish_id` FK restrict, `name_snapshot`, `price_snapshot` > 0, `quantity` 1–50)

## Trade-offs

- **Deterministic parser before LLM vs LLM-only extraction**: Slightly more maintenance for new phrases, but guarantees allergens, diets, and chat budgets cannot be dropped or overridden by prompt injection or model mistakes.
- **Substring search vs embeddings/fuzzy search**: Zero extra infrastructure and exact predictable filtering, at the cost of missing loose synonyms (mitigated by offering safe alternatives when a query returns 0 matches).
- **Timestamp-derived order simulator vs background worker/cron**: Completely stateless and serverless-friendly on Vercel, though status transitions are deterministic rather than driven by real courier events.
- **Neon Postgres with `sin1` region + read-only cold-start retry**: Simple single-database architecture co-located with Singapore; cold starts still add latency on the first query after idle, mitigated by bounded retries on read-only startup lookups only (never retrying writes).
- **Excluding `place_order` from LLM tool list**: Slightly more app code (`pending_confirmations` table + strict yes/button flow), but makes accidental or injected unconfirmed orders impossible inside Genie.
- **SSE polling stream (55s server cap + client reconnect)**: Works reliably on Vercel serverless functions without WebSocket infrastructure; requires client reconnect logic for lifecycles longer than 55 seconds.

## What I Would Do Next

1. Add fuzzy/cuisine-aware matching inside `search_restaurants` so synonyms like `"veg dosa"` can surface related items explicitly tagged as alternatives.
2. Add a `seq` serial column to `chat_messages` as a monotonic tie-breaker alongside `created_at`.
3. Add rate-limiting per user on `/api/genie/chat` and `/api/genie/confirm`.
4. Expand evals with Hinglish multi-turn scenarios and automated CI smoke checks against a preview deployment.
