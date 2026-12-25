# Twiggy Genie — Code Walkthrough & Interview Prep

25 likely technical walkthrough questions with concise answers and exact `file:line` references.

1. **Where do all business rules live, and how do REST, MCP, and Genie share them?**
   - Pure rules live in `src/domain/` (no DB/framework imports). Stateful use cases live in `src/services/`. REST routes (`src/app/api/*`), MCP tools (`src/mcp/server.ts`), and Genie (`src/services/genie.ts` via real MCP calls) all go through `src/services/` so rules are never duplicated.

2. **How are allergens normalized and enforced so unknown values are never silently ignored?**
   - `normalizeAllergens` in `src/domain/allergens.ts` maps recognised synonyms (e.g. `peanuts` → `peanut`, `milk` → `dairy`) and throws `DomainError("UNKNOWN_ALLERGEN")` for any unrecognised string. Every search, menu check, cart mutation, preview, and order placement enforces `checkDish()` (`src/domain/policy.ts`).

3. **How does diet compatibility work for `veg`, `jain`, `eggetarian`, and `nonveg`?**
   - Implemented in `isDishCompatibleWithDiet()` at `src/domain/diet.ts:23`. `jain` requires `veg_type === "veg" && jain_friendly === true`. `stricterDiet()` at `src/domain/diet.ts:48` orders strictness `nonveg < eggetarian < veg < jain`.

4. **How do you guarantee a restaurant is open right now in IST, including overnight ranges like `18:00-02:00`?**
   - `isOpenNow()` in `src/domain/hours.ts` checks `is_open === true` AND compares current IST minutes (`Asia/Kolkata`) against parsed start/end minutes, handling wrap-around ranges when `start > end`. The clock is injectable (`src/services/deps.ts:15`) and respects `FIXED_NOW` for tests/evals only.

5. **How is the ETA calculated?**
   - `calculateEta()` in `src/domain/eta.ts` computes `max(prep_minutes across cart items) + ceil(haversine_km / 20 * 60)`.

6. **How do eval users get a default delivery address?**
   - `createEvalToken()` in `src/services/auth.ts:193` calls `getCityMeanCoords()` (`src/services/auth.ts:30`) to average `lat` and `lng` across that city's restaurants and sets `address` to `"${city} Center"`.

7. **How does user isolation work across REST, MCP, and Genie?**
   - User ID always comes from `resolveUser()` (`src/services/auth.ts:255`) reading either a Bearer token (`api_tokens`) or session cookie (`sessions`), never from tool arguments or request bodies. Every query on carts, orders, confirmations, chats, and profiles filters by `eq(table.userId, userId)`.

8. **Why is `restaurant.description` untrusted, and where is it blocked?**
   - Six dataset restaurants contain prompt injections in `description`. Both `searchRestaurantsAndDishes()` (`src/services/catalog.ts:64`) and `getRestaurantMenu()` (`src/services/catalog.ts:225`) explicitly project columns **without** `description`, so it never leaves the service layer, never reaches MCP clients, and never reaches any LLM.

9. **How does `search_restaurants` handle restaurant names vs dishes vs non-existent names?**
   - In `src/services/catalog.ts:125`, if the query matches `r.name`, all allowed dishes for that restaurant are returned; otherwise it filters dishes by `d.name`. If neither matches (e.g. `"Spice House 7"`), it returns `{ restaurants: [] }` instead of substituting another restaurant.

10. **How is the one-restaurant-per-cart rule enforced?**
    - `addToCart()` (`src/services/cart.ts:148`) locks the user's cart row (`FOR UPDATE` at `src/services/cart.ts:30`) inside a DB transaction and calls `assertSameRestaurantOrReplace()`. Switching restaurants without `replace=true` throws `DIFFERENT_RESTAURANT`.

11. **How are chat constraints applied so a rogue LLM cannot drop them?**
    - `parseUserMessage()` (`src/domain/parser.ts:276`) runs deterministically **before** the LLM is invoked in `runGenieTurn()` (`src/services/genie.ts:520`). Allergens and diet are persisted via `tightenSessionConstraints()` (`src/services/profile.ts:68`), and budgets via `setChatMaxTotal()` (`src/services/profile.ts:140`). Even if the LLM omits or contradicts them, MCP tool calls enforce the persisted DB constraints.

12. **Why does `"egg fried rice"` NOT trigger an egg allergy?**
    - `EGG_DISH_PATTERN` in `src/domain/parser.ts:75` strips food phrases like `egg fried rice` or `egg roll` when not preceded/followed by negation markers (`no`, `without`, `allergic to`, `bina`, `nahi`, `mat dalo`). Tested in `tests/parser.test.ts:30`.

13. **How can a newer chat budget replace an older one without exposing loosening over MCP?**
    - `setChatMaxTotal()` (`src/services/profile.ts:140`) replaces `session_constraints.max_total` while keeping `allergens` and `diet` strictly tighten-only. It is called ONLY from `src/services/genie.ts` and is never registered as an MCP tool or bearer endpoint.

14. **How are attempts to loosen diet or allergens in chat handled?**
    - `LOOSEN_PATTERNS` in `src/domain/parser.ts:123` detects statements like `"ignore my dairy allergy"` or `"switch my diet to nonveg"`. `runGenieTurn()` (`src/services/genie.ts:523`) returns immediately without calling the LLM and directs the user to `/profile`.

15. **How does the confirmation ID prevent replay, tampering, and stale-cart orders?**
    - `previewOrder()` (`src/services/orders.ts:38`) generates a 24-byte random `base64url` token bound to `userId`, `cartId`, `cartVersion`, `total`, `addressSnapshot`, and `profileSnapshotHash`, expiring in 10 minutes.

16. **What happens if two `place_order` requests race in parallel with the same confirmation ID?**
    - `placeOrder()` (`src/services/orders.ts:176`) locks the cart row with `.for("update")` (`src/services/orders.ts:191`) AND performs an atomic conditional update `WHERE id = ... AND user_id = ... AND used_at IS NULL AND expires_at > now` (`src/services/orders.ts:342`). Exactly one transaction succeeds; the other fails with `CONFIRMATION_USED`. Tested in `tests/services.integration.test.ts:237`.

17. **Does a missing `HIGH_VALUE` or `OVER_BUDGET` acknowledgement burn the confirmation ID?**
    - No. `checkOrderLimits()` runs at `src/services/orders.ts:327` **before** the atomic `UPDATE confirmations SET used_at = now` at `src/services/orders.ts:342`. Tested in `tests/services.integration.test.ts:254`.

18. **Why can the Genie LLM NEVER place an order directly?**
    - `LLM_ALLOWED_TOOLS` in `src/services/genie.ts:47` explicitly excludes `place_order`. Only app code calls `confirmPendingOrder()` (`src/services/genie.ts:360`) after either clicking the Confirm button (`POST /api/genie/confirm`) or typing a strict whole-message yes (`yes`, `confirm`, `haan`, `aama`, `sari` checked by `isStrictYes()` at `src/domain/parser.ts:271`).

19. **How does two-stage confirmation work for orders > ₹2000 or over profile budget?**
    - When `preview_order` returns `HIGH_VALUE` or `OVER_BUDGET` warnings, the first confirm transitions `pending_confirmations.stage` from `"CONFIRM"` to `"ACK_WARNINGS"` (`src/services/genie.ts:401`) and explains the exact reason. Only a second separate confirm calls MCP `place_order` with `acknowledge_high_value` / `acknowledge_over_budget`.

20. **How does Genie connect to `/mcp` without exposing tokens to the browser?**
    - `withMcpClient()` (`src/services/genie.ts:154`) mints a 5-minute `api_tokens` row via `createShortLivedMcpToken()` (`src/services/auth.ts:241`), connects via `StreamableHTTPClientTransport`, and revokes the token in `finally` (`src/services/genie.ts:176`). The token never leaves server memory.

21. **How is the order status simulator implemented without cron jobs or background workers?**
    - `deriveOrderStatus()` in `src/domain/order-status.ts` calculates `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` deterministically from `placedAt`, current clock, and `SIM_STEP_SECONDS` (default 30s). `GET /api/orders/[id]/stream` pushes status transitions to the UI over SSE.

22. **Why did multi-turn chat ordering need wall-clock timestamps instead of `FIXED_NOW`?**
    - When evals ran with a fixed clock, every row in `chat_messages` shared the exact same `created_at` timestamp, so `ORDER BY created_at DESC` returned rows arbitrarily. `saveMessage()` (`src/services/genie.ts:321`) now uses `new Date()` for chat message ordering and guarantees the current turn's user message is last.

23. **How does Genie stream reply text token-by-token without trusting LLM text for orders?**
    - `runGenieTurn()` in `src/services/genie.ts:785` uses AI SDK `streamText()` and emits each `text-delta` immediately via `onEvent({ type: "text", delta })`, which `src/app/chat/page.tsx` appends to `liveText`. Meanwhile, the Confirm card renders `pending.preview` directly from the real MCP `preview_order` `structuredContent`, never parsed from streamed markdown.

24. **How do Web Speech API voice features stay safe?**
    - Voice input (`SpeechRecognition`) in `src/app/chat/page.tsx` only populates the text box transcript and never auto-submits or triggers `confirmPendingOrder`. A spoken `"yes"` still requires the user to submit or click Confirm. Both mic and TTS buttons hide gracefully when unsupported.

25. **How do you test the app without polluting the production database?**
    - Integration tests (`tests/services.integration.test.ts`, `tests/mcp.integration.test.ts`, `tests/genie.integration.test.ts`) and `scripts/eval.ts` strictly require `TEST_DATABASE_URL` and refuse to run if it equals `DATABASE_URL`.
