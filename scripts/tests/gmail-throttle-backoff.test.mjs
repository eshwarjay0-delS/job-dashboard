import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseRetryAfterSeconds } from '../../src/lib/gmail-retry-after.ts'

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0)
const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// ── parseRetryAfterSeconds (server side: exactly what Google asked for) ──

test('Retry-After delta-seconds parses exactly, with no fallback floor', () => {
  assert.equal(parseRetryAfterSeconds('30', NOW), 30)
  assert.equal(parseRetryAfterSeconds('120', NOW), 120)
  assert.equal(parseRetryAfterSeconds('0', NOW), 0)
})

test('Retry-After HTTP-date parses and rounds up, never early', () => {
  const date = new Date(NOW + 45_000).toUTCString()
  assert.equal(parseRetryAfterSeconds(date, NOW), 45)
  assert.equal(parseRetryAfterSeconds(new Date(NOW - 30_000).toUTCString(), NOW), 0)
})

test('missing, invalid and unrepresentable Retry-After values parse to null', () => {
  assert.equal(parseRetryAfterSeconds(null, NOW), null)
  assert.equal(parseRetryAfterSeconds('', NOW), null)
  assert.equal(parseRetryAfterSeconds('not a Retry-After value', NOW), null)
  assert.equal(parseRetryAfterSeconds('+30', NOW), null)
  assert.equal(parseRetryAfterSeconds('30.5', NOW), null)
  assert.equal(parseRetryAfterSeconds('-30', NOW), null)
  assert.equal(parseRetryAfterSeconds('999999999999999999999999', NOW), null)
})

// ── Regression guards: the Nov 30 throttle incident, pinned in source ──
// _lib.ts cannot be imported in node (it uses the @/ alias and server-only
// modules), so these assert the exact behaviours that caused the incident
// stay in the shipped source. They fail loudly if a later edit reverts them.

const lib = read('src/app/api/gmail/_lib.ts')

test("the throttle detector recognises Google's usual per-user error, not only rateLimitExceeded", () => {
  assert.ok(lib.includes('userRateLimitExceeded'), 'gmailGet must recognise 403 userRateLimitExceeded')
  assert.ok(lib.includes('quotaExceeded'), 'gmailGet must recognise quotaExceeded')
})

test('a failed sync is recorded so the 5-minute freshness gate applies after a failure', () => {
  const syncFn = lib.slice(lib.indexOf('async function syncAccountCache('), lib.indexOf('const syncing ='))
  assert.ok(syncFn.includes('await setSyncState(sb, userId, acct.id, 0)'), 'failed/partial sync must record the attempt with the coverage watermark reset')
  assert.ok(syncFn.includes('if (threads.failed)'), 'partial syncs must be recorded, not returned early unrecorded')
  assert.ok(!syncFn.includes('not recorded, so the next request tries again'), 'the old unrecorded-failure comment must be gone')
})

test('the freshness gate applies after any recent attempt, not only a wide-enough one', () => {
  const syncFn = lib.slice(lib.indexOf('async function syncAccountCache('), lib.indexOf('const syncing ='))
  assert.ok(syncFn.includes('if (!force && fresh && sync) return null'), 'gate must not require wideEnough')
})

test('an in-flight sync is awaited and returned, never followed by a second sync', () => {
  const onceFn = lib.slice(lib.indexOf('async function syncAccountCacheOnce('), lib.indexOf('export async function fetchClassifiedThreads('))
  assert.ok(onceFn.includes('return running.catch(() => null)'), 'must return the awaited in-flight result')
  assert.ok(!onceFn.includes('if (force) return issue'), 'the old fall-through that launched a second sync must be gone')
})

test('a rate limit carries its Retry-After through issues instead of becoming a generic failure', () => {
  assert.ok(lib.includes('retryAfterSec?: number'), 'AccountIssue must carry retryAfterSec')
  assert.ok(lib.includes('errorRetryAfterSec(e)'), 'toIssue must read the backoff off the error')
  assert.ok(lib.includes('out.rateLimited = !!rateLimit'), 'per-thread throttling must be captured, not swallowed by allSettled')
})

test('interview enrichment does no work at all once every cached thread carries its signal', () => {
  const enrichFn = lib.slice(lib.indexOf('export async function enrichInterviewEvidence('), lib.indexOf('// ── Live discovery'))
  assert.ok(enrichFn.includes('if (candidates.length === 0) return threads'), 'zero candidates must return before any client or account work')
})

const hook = read('src/lib/use-gmail-data.ts')

test('a failed interviews load is surfaced instead of silently becoming zero interviews', () => {
  assert.ok(hook.includes('threadsRes.error || interviewsRes.error'), 'firstErr must include interviewsRes.error')
})

test('an empty failed load serves the saved copy, marked stale, instead of publishing []', () => {
  assert.ok(hook.includes('stale: true, snapshotAt: snap.savedAt'), 'snapshot fallback must mark the copy stale with its saved time')
  assert.ok(hook.includes('Date.now() < throttledUntil'), 'the pulse must hold while a server Retry-After is in force')
})

const overview = read('src/app/dashboard/overview/page.tsx')

test('Overview stops retrying a throttled page once the cooldown exceeds two minutes', () => {
  assert.ok(overview.includes('if (pauseSeconds > 120)'), 'readPage must stop retrying past the threshold')
  assert.ok(overview.includes('staleNote'), 'a stale snapshot must be shown with a banner, not a bare spinner')
})

const mail = read('src/app/dashboard/mail/page.tsx')

test('the Mail Live pill stops claiming Live more than an hour after the last check', () => {
  assert.ok(mail.includes('if (secs > 60 * 60)'), 'LiveIndicator must cap the Live claim at 60 minutes')
  assert.ok(mail.includes('Updated {when}'), 'past the cap it must show when the copy was last checked')
})

// ── Broadened scope (Nov 30 09:00): every Gmail section, not just three ──
// A section read that had no kept copy and came back throttled must say so
// instead of reporting an empty section. The shared helper decides, the
// routes apply it, and the hook fills failed sections from the saved copy.

test('keptThreads carries what the fetch reported, instead of dropping it', () => {
  const kept = read('src/app/api/gmail/_kept.ts')
  assert.ok(kept.includes('issues: AccountIssue[]'), 'keptThreads must return issues')
  assert.ok(kept.includes('const { threads, issues } = await fetchClassifiedThreads'), 'the fetch-when-empty path must keep its issues')
  assert.ok(kept.includes('return { threads, kept: false, issues }'), 'an empty fetch must hand its issues to the caller')
})

test('throttledEmptyReason only fires on no kept copy, no threads, and a reported throttle', () => {
  const lib2 = read('src/app/api/gmail/_lib.ts')
  assert.ok(lib2.includes('export function throttledEmptyReason'), 'the shared helper must exist')
  assert.ok(lib2.includes('if (read.kept || read.threads.length > 0 || read.issues.length === 0) return null'), 'a kept copy, found threads, or no throttle must all mean usable')
})

test('section routes surface their issues instead of dropping them', () => {
  for (const [file, marker] of [
    ['src/app/api/gmail/tracker/route.ts', 'applications, issues'],
    ['src/app/api/gmail/workflow-steps/route.ts', 'steps, issues'],
    ['src/app/api/gmail/followup-radar/route.ts', 'radar, issues'],
    ['src/app/api/gmail/interviews/route.ts', 'issues: kept.issues'],
  ]) {
    assert.ok(read(file).includes(marker), `${file} must return its issues`)
  }
})

test('kept-copy routes answer throttled-and-empty as a failure, not an empty section', () => {
  for (const [file, marker] of [
    ['src/app/api/gmail/interview-track/route.ts', 'throttledEmptyReason(kept)'],
    ['src/app/api/gmail/submission-track/route.ts', 'throttledEmptyReason(kept)'],
    ['src/app/api/gmail/overview/route.ts', 'throttledEmptyReason(kept)'],
    ['src/app/api/gmail/papers/route.ts', 'throttledEmptyReason(kept)'],
    ['src/app/api/gmail/habits/route.ts', 'throttledEmptyReason(found.read)'],
    ['src/app/api/gmail/reply-patterns/route.ts', 'throttledEmptyReason(kept)'],
  ]) {
    assert.ok(read(file).includes(marker), `${file} must guard the throttled-empty read`)
    assert.ok(read(file).includes('if (blocked) return'), `${file} must return the throttle instead of empty data`)
  }
})

test('the drafts route answers a throttle as 429, not as an empty drafts list', () => {
  const drafts = read('src/app/api/gmail/drafts/route.ts')
  assert.ok(drafts.includes('userRateLimitExceeded'), 'drafts must recognise the per-user limit')
  assert.ok(drafts.includes('{ status: 429, headers: { "Retry-After": String(retryAfterSec) } }'), 'drafts must answer 429 with a real Retry-After')
})

test('a failed section is filled from the saved copy, marked stale, instead of a silent zero', () => {
  assert.ok(hook.includes('Per-section last-known-good'), 'fetchAll must have the per-section fallback')
  assert.ok(hook.includes("Couldn't read ${label} just now. Showing your saved copy from ${when}."), 'a substituted section must say it is showing the saved copy')
  assert.ok(hook.includes('sectionFailed(trackerRes'), 'the tracker section must be covered')
  assert.ok(hook.includes('sectionFailed(interviewsRes'), 'the interviews section must be covered')
  assert.ok(hook.includes('sectionFailed(radarRes'), 'the radar section must be covered')
})

// ── Dec 2 follow-up: the cache itself was unreachable, so the gate could
// never engage and the error reason was garbled ────────────────────────────

test('the Gmail cache goes through the service-role client, not the anon client', () => {
  // In owner/skip-login mode the server Supabase client runs as role `anon`
  // with auth.uid() NULL, so the RLS policy `auth.uid() = user_id` refused
  // every cache write (403/42501) and hid every row on read. No sync state
  // was ever recorded, so the 5-minute gate never engaged and every load
  // re-ran the full Gmail fetch until Google throttled us.
  assert.ok(lib.includes('createServiceClient'), '_lib.ts must use the service-role client for the cache')
  assert.ok(lib.includes('gmailCacheClient(sb).from("mfit_gmail_sync")'), 'sync-state reads/writes must go through the cache client')
  assert.ok(lib.includes('gmailCacheClient(sb).from("mfit_gmail_threads")'), 'thread cache reads/writes must go through the cache client')
  const kept = read('src/app/api/gmail/_kept.ts')
  assert.ok(kept.includes('gmailCacheClient(ctx.supabase)'), 'the kept-copy read must go through the cache client too')
})

test('a PostgREST plain-object error is rendered with its real message, not "[object Object]"', () => {
  // postgrest-js returns failures as the parsed JSON error body — a plain
  // object, not an Error — so toIssue's String(e) rendered the RLS refusal
  // as "[object Object]" and hid the cause.
  const issueFn = lib.slice(lib.indexOf('function toIssue('), lib.indexOf('// Sync one account'))
  assert.ok(issueFn.includes('errorMessage(e)'), 'toIssue must extract a message from plain-object errors')
  assert.ok(!issueFn.includes('String(e)'), 'toIssue must not stringify the error directly')
  assert.ok(lib.includes('o.message, o.details, o.hint, o.code'), 'the extractor must prefer message/details/hint/code')
})

test('a stale saved copy is stamped with its own time, never "now"', () => {
  // loadShared stamped every load Date.now(), so a days-old saved copy
  // claimed "Live · just now" and the pill's 1-hour cap could never fire.
  assert.ok(hook.includes('data.stale ? (data.snapshotAt ?? Date.now()) : Date.now()'), 'a stale load must keep the copy\'s own timestamp')
})
