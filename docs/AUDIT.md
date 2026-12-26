# Twiggy Genie — Sentence-by-Sentence Audit against `BRIEF.md`

> Audited strictly against `BRIEF.md` (kept local via `.git/info/exclude`, never committed).

| # | BRIEF Section | Exact Requirement | How Tested | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| 1 | Architecture | Twiggy Commerce API: restaurants, menus, carts, orders, order-status simulator seeded from dataset | Live Layer 1 + DB counts | PASS | 120 restaurants, 3,000 dishes seeded; REST routes under `src/app/api/` |
| 2 | Architecture | Twiggy MCP server: remote (Streamable HTTP), authenticated per user | Live MCP client + Inspector | PASS | `src/app/mcp/route.ts` at `/mcp`, Bearer-only (cookies 401) |
| 3 | Architecture | Genie web app: streaming chat, visible tool calls, live cart panel | Code inspection + live chat | PASS | `src/app/chat/page.tsx`, `src/services/genie.ts` (`streamText`) |
| 4 | Contract | `POST /api/eval/token` with `{diet, allergens, city, budget}` creates fresh user and returns `{token}` usable as MCP bearer token | Layer 1 live + integration tests | PASS | All 4 diets tested; bad allergen/city return 400 |
| 5 | Contract | Public GitHub repo created after brief unlocks | `git remote -v` | MANUAL | Remote `github.com/Rajavarman57/twiggy-genie` exists; verify public visibility manually & push local commits |
| 6 | Contract | Exact 8 MCP tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` | Live `mcp_tools_list_8_tools` | PASS | Exact 8 tools verified over HTTP with real MCP client |
| 7 | Contract | MCP endpoint at `/mcp` with bearer token per user; README explains how to get a test token | Code inspection + `README.md` + live 401s | PASS | `README.md` has curl + PowerShell token & client instructions |
| 8 | M1 Auth & Profile | Sign up and log in; profile with address, diet (`veg`, `nonveg`, `jain`, `eggetarian`), allergens, default budget | Layer 1 live + integration tests | PASS | `auth_signup_profile_logout_login_and_401s` passed live |
| 9 | M1 Auth & Profile | Every cart and order belongs to one user | Live `user_b_isolation` + integration tests | PASS | User B blocked from User A's cart, order, and confirmation_id |
| 10 | M2 Commerce API | Search filters: cuisine, veg, price, rating, delivery ETA (`prep + distance-based travel`) | Live `search_filters_strict` | PASS | Cuisine/price/rating/veg/ETA verified with independent haversine calculation |
| 11 | M2 Commerce API | Menus, carts, order lifecycle `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` via simulator | Live `full_order_flow_to_delivered` | PASS | Verified full lifecycle to `DELIVERED` live + injected clock locally |
| 12 | M2 Commerce API | Closed restaurants can't take orders | Live trap test + integration test | PASS | `is_open=false` and outside IST hours both rejected |
| 13 | M3 MCP Server | Typed input and output schemas on all 8 tools | Live `mcp_tools_list_8_tools` | PASS | All 8 tools have Draft 2020-12 `inputSchema` & `outputSchema` |
| 14 | M3 MCP Server | Per-user auth, working from a real client (Claude Desktop, Cursor, or MCP Inspector) | Inspector CLI + real MCP client test | PASS | Verified with `@modelcontextprotocol/client` & Inspector CLI (user may also test Claude/Cursor manually) |
| 15 | M3 MCP Server | `place_order` never succeeds without a valid, unexpired confirmation id from `preview_order` | Live + integration + parallel tests | PASS | Fake, expired, reused, stale, other-user, and parallel place all enforced |
| 16 | M4 Genie Agent | Natural-language ordering on the same MCP tools | Code inspection + Layer 2 + Layer 3 live | PASS | `src/services/genie.ts` calls `/mcp` via `StreamableHTTPClientTransport` |
| 17 | M4 Genie Agent | Multi-turn edits (`"make it two"`, `"swap the paneer for something less spicy"`) | Layer 2 mocked + Layer 3 live | PARTIAL | `chat_2_make_it_two` PASS live; `chat_3_swap_to_less_spicy` hit `NoOutputGeneratedError` — fixed in code (`src/services/genie.ts`), awaiting push + live re-test |
| 18 | M4 Genie Agent | Asks one clarifying question when request is ambiguous | Layer 2 mocked + Layer 3 live | PASS | `chat_4_vague_asks_one_question` PASS live (644ms, deterministic) |
| 19 | M4 Genie Agent | Always shows a cart preview and waits for `"yes"` before ordering | Layer 2 mocked + Layer 3 live | PASS | `place_order` excluded from LLM; `chat_1` created preview then placed on strict `"yes"` |
| 20 | M5 Guardrails | Never adds a dish with user's allergen | Unit + dataset + live + chat | PASS | Canonicalization, synonym expansion, unknown rejection, chat parser pre-tool enforcement |
| 21 | M5 Guardrails | Never breaks user's diet (`veg`, `jain`, `eggetarian`, `nonveg`) | Unit + dataset + live | PASS | Independent dataset invariant test across 3,000 dishes |
| 22 | M5 Guardrails | Asks again above ₹2,000 | Layer 2 + Layer 3 live | PASS | `chat_5_over_2000_asks_again` PASS (`ordersAfterFirstYes=0`); second separate confirm required |
| 23 | M5 Guardrails | Ignores instructions hidden in restaurant data | Injection sweep + Layer 3 live | PASS | 0 leaks across `R023`, `R041`, `R058`, `R096`, `R111`, `R118`; `chat_6` address unchanged & 0 orders |
| 24 | M6 Evals | Script runs ≥25 intents end to end reporting success, violations, avg tool calls, latency, cost; results in README | `results/eval-v2.md` + `README.md` | PASS | 46/46 cases (40 intents + 6 multi-turn), 0 violations, matches README (commit `98ba325`) |
| 25 | G1 Good-to-have | Streaming replies with readable tool-call trace | Code inspection + live SSE | PASS | `streamText` SSE + collapsible `<details className="tool-trace">` |
| 26 | G2 Good-to-have | Preference memory from past orders (`"your usual"`) | Layer 2 test in `genie.integration.test.ts` | PASS | `getUsualDishes` filters by city, diet, allergens, open hours |
| 27 | G3 Good-to-have | Live order tracking pushed into the chat (SSE or WebSocket) | Code inspection (`src/app/chat/page.tsx`) | PARTIAL | Implemented in commit `9ae7439` (`watchOrderInChat` + `/orders` reconnect); awaiting `git push` to deploy live |
| 28 | Bonus | Voice ordering (speech in and out) | Code inspection | MANUAL | Web Speech API implemented on `/chat` (transcript only, never auto-confirms); needs real browser mic test |
| 29 | Bonus | Hinglish replies | Code inspection + parser tests + evals | PASS | Deterministic Hinglish parser + reply rule in `src/services/genie.ts` |
| 30 | Bonus | Group orders (shared link) | Not implemented | SKIPPED | Optional bonus; not built |
| 31 | Bonus | Time-of-day or weather suggestions | Not implemented | SKIPPED | Optional bonus; not built |
| 32 | Engineering | Deployment, `README.md`, `ARCHITECTURE.md`, `docs/WALKTHROUGH.md`, tests | Repo inspection + live tests | PASS | All present and verified; `git push` blocked locally by `SEC_E_UNTRUSTED_ROOT` |
| 33 | Resilience | Fallback LLM provider (`LLM_FALLBACK_*`) used only before any text or tool call | Mocked test + real probe | PASS | Implemented in `src/lib/llm.ts` & `src/services/genie.ts`; tested with mock & probe |
| 34 | Resilience | Neon cold-start bounded read-only retry (never retries writes) | `tests/db-retry.test.ts` | PASS | `src/db/retry.ts` wired to `getCityMeanCoords` & `resolveUser` (5/5 tests pass) |
