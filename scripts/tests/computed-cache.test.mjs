// Stale-while-revalidate cache for computed Gmail payloads (src/lib/computed-cache.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computedGet, computedSet, computedKey, fingerprint, COMPUTED_FRESH_MS, COMPUTED_STALE_MS } from '../../src/lib/computed-cache.ts'

test('a stored payload is served fresh with its age', () => {
  computedSet('k1', { n: 3 })
  const hit = computedGet('k1')
  assert.ok(hit)
  assert.deepEqual(hit.value, { n: 3 })
  assert.ok(hit.ageMs >= 0 && hit.ageMs < COMPUTED_FRESH_MS)
})

test('a missing key is a miss', () => {
  assert.equal(computedGet('no-such-key-' + Date.now()), null)
})

test('fresh and stale bounds are a minute and ten minutes', () => {
  assert.equal(COMPUTED_FRESH_MS, 60_000)
  assert.equal(COMPUTED_STALE_MS, 600_000)
})

test('keys join their parts and skip empties', () => {
  assert.equal(computedKey(['u1', 'all', 'abc']), 'u1|all|abc')
  assert.equal(computedKey(['u1', undefined, null]), 'u1||')
})

test('fingerprint changes when the rules change and is stable otherwise', () => {
  const a = fingerprint([{ kind: 'sender', value: 'x@example.com' }])
  const b = fingerprint([{ kind: 'sender', value: 'x@example.com' }])
  const c = fingerprint([{ kind: 'sender', value: 'y@example.com' }])
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.equal(fingerprint(null), fingerprint(undefined))
})
