import { DomainError } from "@/domain/errors";

interface RateBucket {
  timestamps: number[];
}

const WINDOW_MS = 60_000;
const buckets = new Map<string, RateBucket>();

export function checkRateLimit(
  key: string,
  limit = 120,
  nowMs = Date.now(),
): void {
  const cutoff = nowMs - WINDOW_MS;
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { timestamps: [] };
    buckets.set(key, bucket);
  }
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
  if (bucket.timestamps.length >= limit) {
    throw new DomainError(
      "RATE_LIMITED",
      "Too many requests. Please wait a minute and try again.",
    );
  }
  bucket.timestamps.push(nowMs);
}
