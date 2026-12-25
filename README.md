# Twiggy Genie

Policy-enforced AI food ordering assistant with a commerce REST API, a Streamable HTTP MCP server (`/mcp`), and a streaming Genie web app — all powered by the same `src/services/` layer.

## Live URL

Not yet deployed from this machine (`vercel` CLI is not installed locally). Deploy with:

```bash
npm i -g vercel
vercel login
vercel link
# Set DATABASE_URL and SIM_STEP_SECONDS (and LLM_PROVIDER, LLM_MODEL, LLM_API_KEY) in Vercel project env.
# NEVER upload .env.local or set FIXED_NOW in production.
vercel --prod
```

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
| `SIM_STEP_SECONDS` | No | Seconds per order-status transition (default `30`) |
| `FIXED_NOW` | Tests/evals only | ISO timestamp override for deterministic hours/tests (never set in production) |
| `LLM_INPUT_PRICE_PER_1M` | No | Input token price (USD / 1M) for `npm run eval` cost reporting |
| `LLM_OUTPUT_PRICE_PER_1M` | No | Output token price (USD / 1M) for `npm run eval` cost reporting |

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

| Run | Cases Completed | Intents Passed | Overall Passed | Constraint Violations | Infra Errors | Avg Tools | p50 Latency | p95 Latency | Total Tokens | Cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `baseline` (partial, stopped by Neon `ECONNRESET`) | 42 / 46 | 36 / 40 (90.0%) | 38 / 42 (90.5%) | 0 | 0 (process exited at #43) | — | — | — | — | $0 (free tier) |
| `after` (`results/eval-after.md`) | **46 / 46** | **37 / 40 (92.5%)** | **40 / 46 (87.0%)** | **0** | **0** | **2.63** | **12,140 ms** | **28,587 ms** | **724,407** | **$0** (free tier / no price env set) |

Evaluated with `google / gemini-3.5-flash-lite`, `FIXED_NOW=2026-12-25T12:00:00+05:30` (daytime IST), deterministic DB/tool-log checks (no LLM judge).

Why the 6 non-passing cases in `after` failed:
- `mt-make-it-two`: User requested a veg dish *under ₹250*; Genie correctly blocked adding a second ₹138 dish (₹276 > ₹250).
- `intent-5`, `intent-15`, `intent-29`, `mt-clarify-then-answer`, `mt-over-2000`: No exact dish name match existed in Pune/Delhi at noon IST; Genie refused honestly instead of substituting a different dish.

## Key Assumptions

- **ETA speed**: `max(prep_minutes) + ceil(haversine_km / 20 * 60)` (20 km/h city courier speed).
- **Eval user address**: Mean `(lat, lng)` of restaurants in the user's city, labelled `"${city} Center"`.
- **Opening hours**: Enforced strictly in `Asia/Kolkata` (IST), supporting overnight ranges (e.g. `18:00-02:00`).
- **Pricing**: `total = sum(price * quantity)` with no taxes or delivery fees. Quantity per line: 1–50.
- **Confirmation**: Single-use, 10-minute TTL, bound to user, cart version, total, and profile snapshot hash.
- **Bonus features**: Browser Web Speech API voice input (populates transcript only; never bypasses Confirm) and optional spoken replies (gracefully hidden if unsupported); Hinglish responses when the user writes Hinglish.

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
