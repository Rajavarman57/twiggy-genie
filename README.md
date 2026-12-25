# Twiggy Genie

Competition build (India AI Open R2, AI Engineer).

## Prerequisites
- Node.js 20+
- PostgreSQL database (e.g., Neon Postgres)

## Setup
1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and fill in `DATABASE_URL` (and `TEST_DATABASE_URL` for integration tests):
   ```bash
   cp .env.example .env.local
   ```
3. Run database migrations:
   ```bash
   npm run db:migrate
   ```
4. Seed the dataset (`data/restaurants.json` and `data/dishes.json`, idempotent):
   ```bash
   npm run db:seed
   ```
   Expected output: `Seed complete: restaurants=120, dishes=3000`.

## Scripts
- `npm run dev` — start Next.js dev server
- `npm run build` — production build
- `npm run lint` — ESLint check
- `npm run typecheck` — strict TypeScript check (`tsc --noEmit`)
- `npm run test` — run Vitest test suite (unit, dataset, integration)
- `npm run db:generate` — generate Drizzle SQL migrations from `src/db/schema.ts`
- `npm run db:migrate` — apply migrations to `DATABASE_URL`
- `npm run db:seed` — validate and idempotently upsert `data/*.json`

## MCP Server (`/mcp`)
Stateless Streamable HTTP MCP endpoint at `/mcp` powered by `mcp-handler` 2.x and `@modelcontextprotocol/server` 2.x.
Every request requires `Authorization: Bearer <token>`. Session cookies are rejected on `/mcp` with HTTP `401`.

### Get a test bearer token
**curl (bash):**
```bash
curl -s -X POST http://127.0.0.1:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":800}'
```

**PowerShell:**
```powershell
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:3000/api/eval/token" `
  -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":800}'
```

### Connect from MCP Inspector (CLI mode)
```bash
npx @modelcontextprotocol/inspector --cli http://127.0.0.1:3000/mcp \
  --transport http \
  --header "Authorization: Bearer <YOUR_TOKEN>" \
  --method tools/list
```

### Connect from Cursor (`~/.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://127.0.0.1:3000/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

### Connect from Claude Desktop / Claude Code
Configure a Streamable HTTP MCP server pointing to `http://127.0.0.1:3000/mcp` with request header:
```json
{
  "Authorization": "Bearer <YOUR_TOKEN>"
}
```

### Tools
| Tool | Purpose | Key parameters |
| --- | --- | --- |
| `search_restaurants` | Search open, allowed restaurants & dishes in user's city | `query?`, `cuisine?`, `veg_only?`, `min_rating?`, `max_price?`, `min_spice?`, `max_eta_minutes?`, `exclude_allergens?`, `diet?`, `max_total?` |
| `get_menu` | Full menu with `allowed` and violation codes | `restaurant_id` |
| `add_to_cart` | Add dish or set exact quantity (`mode="set"`, `0` removes) | `dish_id`, `quantity=1`, `mode="add"\|"set"`, `replace_cart=false`, `exclude_allergens?`, `diet?`, `max_total?` |
| `view_cart` | Inspect current cart, total, ETA, warnings | `{}` |
| `preview_order` | Re-check all rules, issue 10-min single-use `confirmation_id` | `max_total?` |
| `place_order` | Place order atomically with confirmation id + ack flags | `confirmation_id`, `acknowledge_high_value?`, `acknowledge_over_budget?` |
| `track_order` | Track order status derived from timestamps (default latest) | `order_id?` |
| `cancel_order` | Cancel order strictly before `OUT_FOR_DELIVERY` (default latest) | `order_id?` |

> **Security note (honest limitation):** For external MCP clients, the server cryptographically enforces a valid, single-use, unexpired `confirmation_id` bound to the user, cart version, total, and profile snapshot (plus separate high-value/over-budget ack flags). However, a stateless MCP server cannot cryptographically prove that a *human* actually said "yes" inside an external client before that client called `place_order`.
