// In-memory stale-while-revalidate cache for computed Gmail payloads.
//
// The overview and the RTR/rate papers are computed from the kept mail on
// every request: a full cache read plus the per-thread work. That is seconds
// on every load and tens of seconds on a cold start, past what the client
// will wait for — so the page falls back to a days-old saved copy showing
// zeroes. The computed answer changes only when the mail or the person's
// own rules change, so a computed payload is worth keeping for a minute:
// a fresh entry answers at once with no reads at all, a stale one is served
// at once and refreshed in the background, and an entry older than ten
// minutes is never served stale — it is recomputed inline.
//
// One serverless instance holds one copy; a cold start simply recomputes.
// The map is bounded so a long-lived instance cannot grow without end.
const store = new Map<string, { at: number; value: unknown }>()

export const COMPUTED_FRESH_MS = 60_000
export const COMPUTED_STALE_MS = 600_000
const MAX_ENTRIES = 200

export type ComputedHit<T> = { value: T; ageMs: number }

export function computedGet<T>(key: string): ComputedHit<T> | null {
  const e = store.get(key)
  if (!e) return null
  return { value: e.value as T, ageMs: Date.now() - e.at }
}

export function computedSet(key: string, value: unknown): void {
  store.set(key, { at: Date.now(), value })
  if (store.size > MAX_ENTRIES) {
    let oldestKey: string | null = null
    let oldestAt = Number.POSITIVE_INFINITY
    for (const [k, v] of store) {
      if (v.at < oldestAt) { oldestAt = v.at; oldestKey = k }
    }
    if (oldestKey) store.delete(oldestKey)
  }
}

export function computedKey(parts: Array<string | number | undefined | null>): string {
  return parts.map(p => String(p ?? "")).join("|")
}

// A short stable fingerprint of the person's own rules, so a hide/show or a
// changed nudge busts the cached overview at once instead of waiting out the
// minute. Cheap: the rules are already read for the computation.
export function fingerprint(value: unknown): string {
  const s = JSON.stringify(value ?? null)
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0
  return h.toString(36)
}
