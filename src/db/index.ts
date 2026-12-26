import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type AppDb = NodePgDatabase<typeof schema>;

export function createDb(connectionString: string): {
  db: AppDb;
  pool: Pool;
} {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
  });
  // Prevent unhandled EventEmitter errors when Neon terminates an idle connection
  pool.on("error", () => {
    // Next query will establish a fresh connection automatically
  });
  const db = drizzle(pool, { schema });
  return { db, pool };
}

let cached: { db: AppDb; pool: Pool } | null = null;

function ensureDefault(): { db: AppDb; pool: Pool } {
  if (!cached) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error(
        "DATABASE_URL is not set. Add it to .env.local before connecting to Postgres.",
      );
    }
    cached = createDb(connectionString);
  }
  return cached;
}

export function getDb(): AppDb {
  return ensureDefault().db;
}

export function getPool(): Pool {
  return ensureDefault().pool;
}

export { schema };
