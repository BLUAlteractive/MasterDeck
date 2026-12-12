import { ApiFailure } from '../auth/errors';
import { hash } from '../rooms/shared';
/** Bounded per-owner pre-verifier pressure control; durable source award caps live in the database. */
export class DropAdmission {
  private readonly buckets = new Map<
    string,
    { until: number; count: number }
  >();
  constructor(readonly capacity = 10000) {}
  take(owner: string, limit: number, now = Date.now()) {
    for (const [key, b] of this.buckets)
      if (b.until <= now) this.buckets.delete(key);
    const key = hash(owner),
      old = this.buckets.get(key);
    if (
      (!old && this.buckets.size >= this.capacity) ||
      (old && old.count >= limit)
    )
      throw new ApiFailure('DROP_CHECK_RATE_LIMIT', 429);
    this.buckets.set(key, {
      until: old?.until ?? now + 60000,
      count: (old?.count ?? 0) + 1,
    });
  }
}
