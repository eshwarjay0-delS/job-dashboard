# MFit Completion Watch — run37 crawler lease-fencing continuation

Audit time: 2026-11-29 05:22 UTC (2026-11-28 23:22 America/Chicago)

## Repository and production truth

- Canonical repository: `eshwarjay0-delS/job-dashboard`.
- Current master: `50e6eba7b75ddf28a67cf87a6895795e7c74c5e7`.
- Canonical production alias: `job-dashboard-fawn.vercel.app` → READY production deployment `dpl_8j7tKfUvAVRXJsqHrXZvK3v13Aky`, runtime SHA `3400742ba97d2cbc68e2df3e1795ce5c76d9a147`; aliases include `marketfit-app.vercel.app`. Master is ahead of runtime by nine documentation-only commits. No runtime deployment is required for that difference.

## Continue: fence the crawler's database writes

PR [#649](https://github.com/eshwarjay0-delS/job-dashboard/pull/649) is the current approved crawler-reliability branch, DRAFT, mergeable, based on master. Its earlier 15-minute global lease only protected run acquisition/release; an orphaned non-cooperative worker could theoretically outlive expiry and still issue a direct table upsert or retirement after a newer run acquired the lease.

Run37 added:

- `src/lib/crawl/runner.ts`: passes the invocation's UUID lease token to both job upsert and stale-job retirement. Direct job-table writes are removed; both write requests are abort-signal-aware.
- `supabase/migrations/20261128194000_mfit_crawl_run_lease.sql`: service-role-only upsert/retire RPCs lock the lease row with `FOR UPDATE`, validate the current token and expiry, and perform the job mutation inside the same transaction. This serializes a valid write against lease reacquisition and rejects expired/replaced tokens.
- `scripts/tests/crawl-runner-abort.test.mjs`: source-contract checks for lease-row lock/token/expiry/privilege, runner token propagation and direct-write absence, plus a mocked stale-fence error path. These are **not PostgreSQL integration tests**.

Code/test commit: `e43f6c95b47c09ec86a6d7ba0b2e7b4d602405c9`. PR #649 also contains the Run37 documentation commits; see the PR for its current exact head.

### Remote verification

- Regression check at exact head: `141239089792` — SUCCESS. It includes the crawler test file.
- Crawler-freshness, manual-only, schema, Kompas baseline and confirmed-skill checks at exact head — SUCCESS.
- Full CI run `46228591979` was in progress: Lint and Type-check had succeeded; the replay timeline step was running when documented. Build and the remaining suite were not yet verified.
- No local checkout/test/build was possible. `git ls-remote` failed with `Could not resolve host: github.com`; GitHub source and remote Actions were accessible.

**Not shipped:** PR #649 is still DRAFT; there is no protected preview, migration `20261128194000_mfit_crawl_run_lease` is not applied, and no crawl/portal request/production row mutation/deployment was performed. The older PR #648 is stale and non-mergeable; do not merge it.

## Production crawler freshness (read-only)

Project `ruajlrzmxzprmmngluxy` is ACTIVE_HEALTHY. A read-only SQL snapshot returned:

- 14,566 total rows; 12,407 active.
- 8,850 active contract rows; **0 active contract rows fresh within 14 days**.
- Latest `last_seen_at`: 10 Nov 2026 11:01:11.191 UTC.
- Latest run: 10 Nov 11:00:24–11:01:11 UTC, 6,818 found/upserted, one Inspyr abort.

The stored data is stale, not empty. The owner correction still makes the vendor crawler manual/on-demand only. Do not weaken freshness or clearance filtering and do not run a crawl automatically.

## Remaining approved backlog snapshot

- **WhatsApp resume incident (17 Oct, 17:28 Chicago):** issue #201 remains OPEN and #411 is DRAFT/non-mergeable, 141 commits ahead/165 behind its base. Direct approval for the uploaded-DOCX timeout-send fallback is not recovered. The original/output DOCX, per-run R2 object/version, request/webhook correlation, Meta ID and signed delivery/read receipt remain missing. No resend, real WhatsApp test, or model run.
- **Resume/JD confirmed experience:** merged #616 is in current production ancestry. #466 remains DRAFT/non-mergeable on an old base; exact owner bundle, explicit confirmation and exported DOCX review are missing. No 95–100% factual match or live 98% claim.
- **Poke-inspired Gmail/mobile:** core four-account digest/mobile and account-switch/Retry-After fixes are in production ancestry. #435 remains DRAFT/non-mergeable on an old base; protected preview, OAuth, two-inbox collision, selected-From preservation and narrow-phone acceptance remain. Proactive worker/scheduler/notifications/sending remain OFF; no Gmail read/sync or message action.
- **Kompas:** #647 has seven green gates but remains held until 29 Nov **Chicago time**. This run is still 28 Nov CT; do not merge/deploy ahead of the gate. Real 50-pair comparison/human grading and native Windows/WhatsApp/mobile acceptance remain open. Canonical production is not claimed to have these new S10 changes.
- **Cross-session coordination:** MFit Safe Merge Gate and Kompas Continuous Voice Delivery automations are disabled; no separate Bible-Keeper automation appeared in the accessible automation list. Avoid duplicating voice work.

## Next gate

Wait for full CI on the exact PR #649 head. If it passes, keep the PR reviewable and DRAFT until independent source review and a legitimate protected preview are available. Then apply the service-only migration in a controlled environment, verify write fencing and rollback, and only afterward obtain authorization for a manual crawl. Do not equate source tests or READY metadata with live crawler freshness.
