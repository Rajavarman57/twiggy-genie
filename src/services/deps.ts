import { getDb, type AppDb } from "@/db";
import { getNow } from "@/domain/hours";
import { getSimStepSeconds } from "@/domain/order-status";

export interface ServiceDeps {
  db?: AppDb;
  clock?: () => Date;
  simStepSeconds?: number;
}

export function resolveDb(deps?: ServiceDeps): AppDb {
  return deps?.db ?? getDb();
}

export function resolveNow(deps?: ServiceDeps): Date {
  return getNow(deps?.clock);
}

export function resolveStepSeconds(deps?: ServiceDeps): number {
  return getSimStepSeconds(deps?.simStepSeconds);
}
