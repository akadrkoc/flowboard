// Basit, in-memory sliding-window rate limiter.
//
// Tek process icin tasarlandi (Next dev server + custom Socket.io server).
// Coklu instance'a cikildiginda Redis tabanli bir cozume gecilmesi gerek.
// Sabit aralikli bir sweep ile expire olmus bucket'lari temizler.

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

// Sahte anahtarlarla bellegin dolmasini onler.
export const MAX_BUCKETS = 10_000;

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  resetAt: number;
}

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
}

export function rateLimit(
  key: string,
  { limit, windowMs }: RateLimitOptions
): RateLimitResult {
  const now = Date.now();
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    const resetAt = now + windowMs;
    buckets.delete(key);
    if (buckets.size >= MAX_BUCKETS) makeRoom(now);
    buckets.set(key, { count: 1, resetAt });
    return { ok: true, remaining: limit - 1, resetAt };
  }

  if (existing.count >= limit) {
    return { ok: false, remaining: 0, resetAt: existing.resetAt };
  }

  existing.count += 1;
  return {
    ok: true,
    remaining: limit - existing.count,
    resetAt: existing.resetAt,
  };
}

export function resetRateLimit(key: string): void {
  buckets.delete(key);
}

export function bucketCount(): number {
  return buckets.size;
}

export function retryAfterSeconds(result: RateLimitResult): number {
  return Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000));
}

function deleteExpired(now: number): void {
  buckets.forEach((bucket, key) => {
    if (bucket.resetAt <= now) buckets.delete(key);
  });
}

/** Once suresi dolanlari, yetmezse en eski eklenen bucket'i siler. */
function makeRoom(now: number): void {
  deleteExpired(now);
  if (buckets.size < MAX_BUCKETS) return;
  // Map ekleme sirasini korur; ilk anahtar en eskisidir.
  const oldest = buckets.keys().next().value;
  if (oldest !== undefined) buckets.delete(oldest);
}

let lastSweep = Date.now();
export function sweepExpired(): void {
  const now = Date.now();
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  deleteExpired(now);
}
