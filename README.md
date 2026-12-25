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
2. Copy `.env.example` to `.env.local` and fill in `DATABASE_URL`:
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
- `npm run test` — run Vitest test suite
- `npm run db:generate` — generate Drizzle SQL migrations from `src/db/schema.ts`
- `npm run db:migrate` — apply migrations to `DATABASE_URL`
- `npm run db:seed` — validate and idempotently upsert `data/*.json`
