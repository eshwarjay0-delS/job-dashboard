# MFit Completion Watch — run36 backlog reconciliation

Audit time: 2026-11-29 01:19 UTC (2026-11-28 19:19 America/Chicago)

## Repository and release truth

- Canonical repository: `eshwarjay0-delS/job-dashboard`.
- Master: `50e6eba7b75ddf28a67cf87a6895795e7c74c5e7`.
- Production alias: `job-dashboard-fawn.vercel.app` → READY deployment `dpl_8j7tKfUvAVRXJsqHrXZvK3v13Aky`, runtime SHA `3400742ba97d2cbc68e2df3e1795ce5c76d9a147`.
- Master is nine commits ahead/zero behind production. The full compare lists only `docs/completion-watch.md`, the run31 research note, Plan Journal and REA. The latest Vercel deployment for master 50e6 was CANCELED by the ignored-build step. There is no new runtime source release in those nine commits.

## Approved manual contract crawler — PR #649

Exact current head: `3f0cbdf462feee6e44e0837949697a81d2e67174`, based on master 50e6, 59 commits ahead/zero behind, mergeable but DRAFT.

All six exact-head remote checks are SUCCESS:

| Gate | Run |
|---|---:|
| Full CI — lint, typecheck, build | 46205332925 |
| Crawler regression | 46205332989 |
| Crawler freshness/classification | 46205332935 |
| Manual-only guard | 46205332979 |
| Plan/REA schema | 46205333028 |
| Kompas baseline | 46205332949 |

The branch adds bounded 1-second timeout drain, quarantine for non-cooperative work, a process-local portal reservation, a service-only PostgreSQL global lease with token-bound acquire/release and 15-minute expiry, abort propagation to fetch and Supabase writes, a 300-second manual POST route, fail-closed audit-row insertion and surfaced completion-write errors. It retains manual/on-demand only, 600 ms pacing, 25-second request timeout, clearance/freshness bounds, Robert Half manual-only and eTeam exclusion.

**Hard release gates:** Vercel preview lookup for the exact head returned zero deployments. Supabase is ACTIVE_HEALTHY, but migration `20261128194000_mfit_crawl_run_lease` is absent from the migration ledger and `public.mfit_crawl_run_leases` is absent. Do not merge/deploy before independent review, a legitimate protected preview, and controlled service-only migration. No local checkout/dependencies or local test/build exists in this runtime; the branch's previous CI audit run `44842752926`, job `136654945477`, read the installed Next.js 16.3.8 Route Handler guide. Remote exact-head CI is evidence, not local execution or production acceptance.

## Production crawler freshness

Read-only SQL snapshot:

- 14,566 total rows; 12,407 active.
- 8,850 active contract rows; zero active contract rows fresh within 14 days.
- Latest `last_seen_at`: 10 Nov 2026 11:01:11 UTC.
- Latest run: 10 Nov 2026 11:00:24–11:01:11 UTC; 6,818 found/upserted; one Inspyr abort.

This is stale stored data, not an empty table. No crawl, portal request, row mutation, scheduler or application submission was triggered. A live crawl remains a separate explicit manual action.

## WhatsApp resume incident and approval boundary

The 17 Oct 2026 17:28 Chicago delivery remains **UNVERIFIED**. Scoped prior-context retrieval recovered direct 11/12 Oct constraints: preserve original resumes, do not reformat, and separate libraries by email. It did not recover direct owner approval for closest-library fallback or uploaded-original timeout fallback sending. Assistant summaries and PR text are not approval. PR #411 remains DRAFT/unapproved for those behaviors.

Read-only iZap status at 2026-11-29T01:19:10Z: one business, zero WhatsApp numbers, disconnected registration, webhook/history/sending never observed. That connector business is not proven to be the MarketFit incident number. Missing evidence: exact uploaded source DOCX, generated output DOCX, per-run R2 object/version, request/webhook correlation, Meta outbound ID and signed delivery/read receipt. No send, replay, R2 write or model call.

## Resume/JD confirmed-experience alignment

PR #616 merge `6f3cdcb261aa6aca19c82a743ab6efb55af01531` is an ancestor of production (production is 45 commits ahead/zero behind). Current source includes explicit candidate-confirmation parsing, non-candidate/team/client/vendor attribution filtering and role-scoped placement only in relevant existing project bullets. The direct 5 Nov approval supports named confirmed skills across relevant roles, not new employers/projects/actions/outcomes/metrics/credentials or unrelated OCM. No owner-authorized resume/JD/confirmation bundle or exported DOCX was processed. No live 95–100% or 98% match claim.

Gemini approval boundary remains: ATS score/feedback and missing/weak keyword identification are approved; automatic correction/re-export/recheck is not.

## Poke-inspired Gmail/mobile

- PR #646 account-switch generation guard is in production ancestry (merge `5d5f287fa3393b7f2e5d233cc455869a50a3e4ae`).
- PR #458 bounded Gmail Retry-After helper is in production ancestry (commit `e035b4131ea34a62ba31e51dca198d77b3d0057e`). It handles delta-seconds and HTTP-date without shortening server delays; waits beyond 24 hours become a hold.
- PR #474 remains DRAFT/nonmergeable and 116 commits behind, with no exact-head checks. Four accounts maximum, per-account/thread identity, selected-From and normal-flow mobile navigation are the approved scope. Proactive Poke workers, scheduling, notifications and sending remain disabled. No Gmail OAuth, two-inbox, reconnect or narrow-phone acceptance occurred.

## Kompas

PR #647 S10 has seven exact-head green checks, but its owner-set first-deploy gate is 29 Nov Chicago time and has not opened at this audit. Do not merge/deploy early. Supabase read-only aggregates: 22 account-session rows, one distinct owner, 15 active and seven tombstones; 28 artifacts across 13 sessions, latest update 9 Nov 2026 21:47 UTC. This corrects the earlier zero-row observation but does not prove recent sync or two-device/native acceptance. Issue #120 remains open for 50 actual same-question Kompas/ChatGPT pairs, independent human 0–4 scorecards and native Windows/WhatsApp/mobile acceptance. Kompas Continuous Voice Delivery is disabled; no duplicate voice/caption work.

## Explicit non-actions and next gates

No code/runtime source was changed in this run. No local test/build, protected preview, database migration, live crawl, portal request, Gmail OAuth/inbox access, email/WhatsApp send/replay, model call, DOCX export or user-device acceptance occurred.

**Continue:** finish PR #649 independent review, supported Vercel duration confirmation, protected preview and controlled service-only lease migration before merge/deploy. After release, verify exact READY SHA and canonical alias and run only a lock-only smoke. Do not run a live crawl without separate explicit manual authorization. Keep #411 fallback sending unapproved; preserve the WhatsApp incident as unverified; keep #474 DRAFT until clean restack and owner-consented acceptance; obtain a real authorized resume/JD/confirmation bundle and inspect DOCX; wait for #647's 29 Nov CT owner gate and keep Kompas 50-pair/native acceptance open.
