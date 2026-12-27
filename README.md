# Twiggy Genie

Policy-enforced AI food ordering assistant with a commerce REST API, a Streamable HTTP MCP server (`/mcp`), and a streaming Genie web app — all powered by the same `src/services/` layer.

## Live URL

- **App / Genie Chat**: https://twiggy-genie-gamma-wheat.vercel.app/chat
- **MCP Endpoint**: https://twiggy-genie-gamma-wheat.vercel.app/mcp
- **Vercel Region**: `sin1` (Singapore, co-located with Neon `ap-southeast-1`) via `vercel.json`
- **Function `maxDuration`**: `60` seconds on `/api/genie/chat`, `/api/genie/confirm`, and `/api/orders/[id]/stream`

## Setup

```bash
npm install
cp .env.example .env.local   # fill in DATABASE_URL, TEST_DATABASE_URL, LLM_* keys
npm run db:migrate
npm run db:seed
npm run dev
```

Open `http://localhost:3000`.

## Environment Variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Neon Postgres connection string for the app |
| `TEST_DATABASE_URL` | Tests/evals | Separate Neon Postgres database for integration tests & evals (never equals `DATABASE_URL`) |
| `LLM_PROVIDER` | Yes | `google`, `groq`, or `openrouter` |
| `LLM_MODEL` | Yes | Model id supporting tool calling (evaluated with `gemini-3.5-flash-lite`) |
| `LLM_API_KEY` | Yes | API key for the chosen provider |
| `LLM_FALLBACK_PROVIDER` | No | Optional fallback provider (`google`, `groq`, or `openrouter`), used only if primary fails before any text or tool call |
| `LLM_FALLBACK_MODEL` | No | Optional fallback model id |
| `LLM_FALLBACK_API_KEY` | No | Optional fallback API key |
| `APP_BASE_URL` | Optional | Public origin used by Genie server routes to reach `/mcp` (e.g. `https://twiggy-genie-gamma-wheat.vercel.app`; falls back to incoming request origin when unset) |
| `SIM_STEP_SECONDS` | No | Seconds per order-status transition (default `30`) |
| `FIXED_NOW` | Tests/evals only | ISO timestamp override for deterministic hours/tests (never set in production) |
| `LLM_INPUT_PRICE_PER_1M` | No | Input token price (USD / 1M) for `npm run eval` cost reporting |
| `LLM_OUTPUT_PRICE_PER_1M` | No | Output token price (USD / 1M) for `npm run eval` cost reporting |

## Test Logins

Two throwaway demo accounts created via normal signup on the live site (login verified on both; passwords used nowhere else):

| Profile | Email | Password | City | Diet | Allergens | Default Budget |
| --- | --- | --- | --- | --- | --- | --- |
| Veg + peanut allergy | `twiggy-demo-veg@example.com` | `TwiggyDemoVeg!2026` | Bengaluru | `veg` | `peanut` | ₹500 |
| Non-veg | `twiggy-demo-nonveg@example.com` | `TwiggyDemoNonVeg!2026` | Bengaluru | `nonveg` | none | ₹800 |

## Feature Status

| Item | Requirement | Status | Notes |
| --- | --- | --- | --- |
| M1 | Auth & profile (signup/login, address, diet, allergens, budget, user isolation) | Working | Verified live (`auth_signup_profile_logout_login_and_401s`, `user_b_isolation`) |
| M2 | Commerce API (search filters, ETA formula, menus, carts, order lifecycle, closed restaurants) | Working | Verified live (`search_filters_strict`, `full_order_flow_to_delivered`, `cancel_early_and_after_out_for_delivery`) |
| M3 | MCP server (`/mcp`, 8 tools with input/output schemas, per-user bearer auth, confirmation ID) | Working | Verified with real `@modelcontextprotocol/client` & Inspector CLI |
| M4 | Genie agent (natural language on MCP tools, multi-turn edits, clarify, preview + `"yes"`) | Partial | Preview-before-yes, `"make it two"`, & Hinglish verified live; empty-stream swap fix (`dae15b6`) & strict `chat_5` (`81962d4`) are deployed on `origin/main` (swap & `chat_5` live re-verification pending manual check) |
| M5 | Guardrails in code (allergens, diet, >₹2000 ask again, prompt injection defense) | Working | Unit, dataset (3,000 dishes), MCP & live injection sweep (6 restaurants, 0 leaks) |
| M6 | Evals (≥25 intents, success, violations, tool calls, latency, cost in README) | Working | 46/46 cases (40 intents + 6 multi-turn) at commit `98ba325` (`results/eval-v2.md`); 0 violations |
| G1 | Streaming replies with readable tool-call trace | Working | `streamText` SSE + collapsible trace in `/chat` |
| G2 | Preference memory from past orders (`"your usual"`) | Working | Policy-filtered `getUsualDishes()` tested in `tests/genie.integration.test.ts` |
| G3 | Live order tracking pushed into the chat (SSE) | Partial | Code deployed on `origin/main` (`9ae7439`: `/chat` SSE subscription + `/orders` reconnect); live browser UI verification pending manual check |
| Bonus | Hinglish (typed Roman script) | Working | Verified live with `"kuch teekha chahiye 300 ke andar"` → `maxTotal=300`, `₹184` preview in Hinglish |
| Bonus | Voice ordering (speech in / speech out) | Not verified | Experimental Web Speech API (`en-IN`, transcript only); not claimed as a verified bonus |
| Bonus | Group orders (shared link) | Not built | — |
| Bonus | Time-of-day or weather suggestions | Not built | — |

## AI Usage Log

- **Code generation**: Google Antigravity generated the implementation from step-by-step prompts drafted with Claude.
- **What the author did directly**: Created and managed accounts (GitHub, Vercel, Neon Postgres, LLM API keys), configured environment variables and deployments, provided the dataset, reviewed reports, and performed manual testing/acceptance decisions.
- **How output was verified**: Every change was verified with `tsc --noEmit`, ESLint, Vitest unit/dataset/integration tests (real `TEST_DATABASE_URL`, real MCP client, mocked LLM), Next.js production builds, live HTTP + MCP Layer 1 tests (`npm run test:live`), targeted live LLM probes, and git secret scans.

## Test Bearer Token & MCP Client Connection

Create an isolated eval user + bearer token:

```bash
curl -s -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Connect any Streamable HTTP MCP client (or MCP Inspector) to:

- **URL**: `http://localhost:3000/mcp` (or `<LIVE_URL>/mcp`)
- **Header**: `Authorization: Bearer <token>`

Exposed tools (8): `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.  
*(The Genie web app only exposes 7 tools to its LLM; `place_order` is called strictly by app code after confirmation.)*

## Eval Results

Run `npm run eval` (supports `--resume` and `--label <name>`, saves JSON + markdown in `results/`).

| Run | Commit | Cases Completed | Intents Passed | Overall Passed | Constraint Violations | Infra Errors | Avg Tools | p50 Latency | p95 Latency | Total Tokens | Est. List Cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `baseline` (partial, Neon `ECONNRESET`) | `3fe8b75` | 42 / 46 | 36 / 40 (90.0%) | 38 / 42 (90.5%) | 0 | 0 (exited #43) | — | — | — | — | $0 (free tier) |
| `after` (`results/eval-after.md`) | `3fe8b75` | 46 / 46 | 37 / 40 (92.5%) | 40 / 46 (87.0%) | 0 | 0 | 2.63 | 12,140 ms | 28,587 ms | 724,407 | $0 (free tier; no price env) |
| `v2` (`results/eval-v2.md`, `streamText` + alternatives + updated `mt-make-it-two` scorer) | `98ba325` | **46 / 46** | **37 / 40 (92.5%)** | **41 / 46 (89.1%)** | **0** | **0** | **2.28** | **11,265 ms** | **24,178 ms** | **729,447** | **$0.232771** (`$0.30/$2.50` per 1M)* |

*\*Estimated list-price cost for `google / gemini-3.5-flash-lite` on Paid Tier (Standard): `$0.30` / 1M input tokens, `$2.50` / 1M output tokens (source: `ai.google.dev`, checked 2026-12-25). Actual spend on the free tier was `$0`.*

Evaluated with `FIXED_NOW=2026-12-25T12:00:00+05:30` (daytime IST), deterministic DB/tool-log checks (no LLM judge). Scorer change in `v2`: for `mt-make-it-two`, a budget block passes only when the cart is unchanged AND the reply explains the limit (`250`, `limit`, `budget`, `exceed`, or `max`).

Why the 5 non-passing cases in `v2` failed:
- `intent-5`, `intent-15`, `intent-29`, `mt-clarify-then-answer`, `mt-over-2000`: No exact dish-name match existed in Pune/Delhi at noon IST; Genie plainly said the dish was unavailable, offered up to 3 real constraint-safe alternatives, and added nothing to the cart.

## Key Assumptions

- **ETA speed**: `max(prep_minutes) + ceil(haversine_km / 20 * 60)` (20 km/h city courier speed).
- **Eval user address**: Mean `(lat, lng)` of restaurants in the user's city, labelled `"${city} Center"`.
- **Opening hours**: Enforced strictly in `Asia/Kolkata` (IST), supporting overnight ranges (e.g. `18:00-02:00`).
- **Pricing**: `total = sum(price * quantity)` with no taxes or delivery fees. Quantity per line: 1–50.
- **Confirmation**: Single-use, 10-minute TTL, bound to user, cart version, total, and profile snapshot hash.
- **Hinglish (verified live)**: Typed Hinglish requests (e.g. `"kuch teekha chahiye 300 ke andar"`) are parsed deterministically (`maxTotal=300`) and answered in Roman-script Hinglish with real tool calls (`search_restaurants` → `add_to_cart` → `preview_order` ₹184).
- **Voice input / spoken replies (experimental, not verified)**: Uses the browser Web Speech API (`en-IN`, Roman script; transcript only, never auto-confirms). Not claimed as a verified bonus.

## Limitations

- Single-city delivery per user profile.
- Search uses exact substring matching on restaurant and dish names (no embeddings/fuzzy synonyms).
- Order status advances deterministically from timestamps rather than a real courier webhook.
- Free-tier LLM latency is higher (`p50 ~12s`).

## Commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run eval
npx tsx scripts/smoke.ts http://localhost:3000
```
