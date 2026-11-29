# MFit Completion Watch — Run40 (29 November 2026)

## Continue

**Continue: restack the approved manual crawler lease-fencing work and obtain exact-head PostgreSQL CI evidence.** The existing #649 branch is non-mergeable after master advanced with documentation; source changes were reapplied to current master rather than force-merging or discarding another developer's work.

## Current master and production

- Current master candidate: `d790f19c941bca495d164018eb578b07ea941c03`; it is one documentation-only commit ahead of `50e6eba7b75ddf28a67cf87a6895795e7c74c5e7`.
- Canonical `job-dashboard-fawn.vercel.app` alias maps independently to READY production deployment `dpl_8j7tKfUvAVRXJsqHrXZvK3v13Aky`, runtime SHA `3400742ba97d2cbc68e2df3e1795ce5c76d9a147`. No runtime deploy is warranted for documentation-only master differences.
- Prior PR #649 head `1f17924d86871576d3ebde5169aabbac430f48bb` has all six remote gates SUCCESS: full CI 46229051210, crawler freshness 46229051265, manual-only 46229051264, Plan/REA 46229051199, Kompas baseline 46229051247, confirmed-skill 46229051190. These results are not transferable to a new restack.

## Source review

The current PR #649 runner passes the lease UUID to server-side upsert and retirement RPCs. Both functions lock the lease row, validate token and expiry, and perform the job mutation in the same PostgreSQL transaction. The direct job-table write path is removed. The service-only lease acquisition/release and RLS/privilege boundary remain in the migration.

## Run40 implementation

A current-master branch, `fix/crawler-postgres-fencing-run40-restack`, re-applies the reviewed runner, collector, routes, migration, and source tests, and adds the reviewable PR #656 (ready for review)(https://github.com/eshwarjay0-delS/job-dashboard/pull/656) (initial head `d2f45683a9ed0586b33333b7f3d358fd15f87b6e):

1. `scripts/tests/crawl-lease-postgres.sql`: applies assertions to a real disposable PostgreSQL database for service-role RPC access, no direct lease-table reads, RLS, token A normal write/retirement, expiry rejection, token B reacquisition, stale A rejection after replacement, B write/retirement, and release.
2. `.github/workflows/ci.yml`: a crawler-branch-only PostgreSQL 16 job that applies the base schema and lease migration, runs the SQL assertions, and races five pairs of lease-acquisition requests. Each pair must produce exactly one winner and the winner must release.

The PostgreSQL integration job **passed on initial head f3aabbe** in full CI run 46246692079: base schema/migration applied, SQL assertions passed, and five concurrent lease races each had one winner. The full CI lint and Plan/REA schema jobs failed because the Run40 journal/REA entries were missing trailing array commas; corrected on the branch in commits bdd6911758745efad0b6308b33de58cf84423238 and 0bc8ae12aa453406ef2ef2a6febfbf67e3fbe06f. The latest-head rerun is pending. This is not a release. The local container cannot resolve GitHub and has no PostgreSQL client/server or Docker, so no local test/build was possible.

## Release gates still closed

- Original PR #649 remains DRAFT/non-mergeable. The current-master restack is open as ready-for-review PR #656 and remains unmerged.
- Production migration `20261128194000_mfit_crawl_run_lease` is absent and unapplied.
- Isolated Supabase development-branch creation requires explicit cost confirmation; no branch or cost was incurred.
- Protected Vercel preview requires the authorized private `KOMPAS_VERCEL_API_TOKEN`; none was supplied.
- Latest-head CI rerun, independent review, rollback evidence, protected preview, production READY + canonical alias, lock-only smoke, and separate manual crawl authorization remain pending. Initial-head PostgreSQL integration passed but does not transfer to latest head. No crawl or portal request was made.

## Additional Run40 WhatsApp evidence\n\nRead-only iZap diagnosis checked at 2026-11-29T09:19:12.885089Z: `connected=false`, no number, registration disconnected, no live inbound, outbound or history backfill. Targeted Library searches did not find the original 17 Oct 17:28 DOCX, and scoped prior-context retrieval found no matching conversation. These searches are limited, not exhaustive. No message was sent or replayed.\n\n## Remaining owner priorities (unchanged, not falsely closed)

- 17 Oct 17:28 Chicago WhatsApp resume failure: exact source/output DOCX, R2 object/version, webhook correlation, Meta outbound ID and signed receipt are still missing; iZap has no connected number. Do not replay/send.
- Resume/JD/confirmed-experience: #616 source is live, but the authorized resume/JD/first-person-confirmation bundle and exported DOCX acceptance are missing; no live ATS coverage score.
- Poke-inspired Gmail/mobile: #646 account-switch guard is live, but sync rows are stale; preserve per-account/thread/selected-From isolation and keep proactive worker/scheduler/notifications/sending disabled.
- Contract job data is stale; manual/on-demand only, no cron. Keep proposed #653 no-baseline swipe-refine unapproved.
- Kompas: #647 date gate is not release authorization; real 50-pair/human grading, native Windows/mobile/WhatsApp acceptance, refresh-token issue #147 and session convergence #148 remain open.

## CI trigger correction\n\nInitial PR #656 ran its checks only on head f3aabbe; later branch updates through GitHub file APIs did not trigger another workflow run. A fresh branch based on that updated source/docs is being opened as a new PR so GitHub Actions will validate the latest head. The initial PostgreSQL pass remains useful evidence but is not a substitute for current-head checks.\n\n## Evidence and commits

- Current-master source restack commits: `9bf4116d809da3440462b50ae1a2bfc6df722fb3`, `6896dfe4775abab35285b3301be2e7336302ceae`, `53fad8a97a4472b5e813c46fb96a0ebbe19c230`, `b1f3c1a897b5d15cfa1f2ffc4d77e99055cf88f5`, `f0c02ce031d3f739f3f1ad7bf10b39307f6f504d`, `72521b1a3b1e7ba7e70642be098729b7669fbd0`, `e911f98d2e3896d76de425bb9b35b8cd061778f6`, `de8e7d238d8e253fa1a3e9e89138b385be86603e`.
- Integration-test/migration/workflow commits: `06fd85cb841fb8e68427995fed23e352abe12aa7`, `55ddb3726ab2e080c6db3da7d06d970a8ede476e`, `c448d5ef8a7aa861db0bc9501075904af9cfc71b`, `db6033208201a74e1037af7a0ac7cd485fa50394`.
- Existing PR #649 source review and remote CI evidence: https://github.com/eshwarjay0-delS/job-dashboard/pull/649. Its current-master restack remains to be reviewed in a new PR.

