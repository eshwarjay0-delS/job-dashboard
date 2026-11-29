# Contract crawler location/remote filters — Run44, 29 November 2026

## Request and approval
The current completion-watch task explicitly prioritizes the approved contract-job search/crawler backlog. The server-side location/remote-filter follow-up was already recorded in PR #617 as approved. This run did not expand crawl scope or authorize a portal crawl.

## Source review and restack safety
PR #617 was based on 6f3cdcb261aa6aca19c82a743ab6efb55af01531. The current master blob SHA matched that base for all five files before the restack: scripts/tests/apply-clearance-filter.test.mjs, scripts/tests/crawl-freshness.test.mjs, src/app/api/crawl/jobs/route.ts, src/app/dashboard/apply/page.tsx and src/lib/crawl/search.ts. The code was copied from PR #617 head d3b4d899249e0b4cca282dedecf05f0fe8b354c2 into a new branch on current master.


## Implemented on the branch
- API applies sanitized location terms (bounded to four) and remote-only filter before the crawler's bounded query.
- Apply sends location and remote parameters to the crawler endpoint.
- The crawler-lane snapshot is no longer post-filtered client-side after its 100-row fetch; the live aggregator lane still applies the same location/remote filters.
- Existing regression coverage was restacked for safe normalization/capping and pre-scan filter behavior.

Code commit: 18afae0143297e1ec48d0aa887e7802d00aac37e.

## Verification and limits
Current master and PR #617 base source blob hashes matched for all five files. This is a remote source comparison, not a local repository execution. The prior #617 CI results are not transferred to the new head. The exact-head CI, freshness, manual-only, Plan/REA, Kompas baseline and confirmed-skill gates must be checked after the PR opens. No protected preview/API smoke, crawl, portal request, database mutation, application submission or production deployment occurred.


## Release gate and next step
Keep manual/on-demand only. Require exact-head CI, source review, protected preview, public API smoke, rollback evidence and the unresolved lease/retirement safety review before merging or deploying. Do not run a live crawl or portal request without explicit authorization.


### Run44 schema correction

The initial PR #660 exact-head schema check 46293275902 failed at scripts/tests/rea-register.test.mjs:15 because the existing Run43 REA entry referenced supabase/migrations/20261128194000_mfit_crawl_run_lease.sql, which is not present on current master (it is proposed in PR #657). The REA source locator is corrected to the #657 URL rather than treating the migration as merged. Full CI 46293276008 and regression 46293275900 were still IN_PROGRESS at the last check; baseline, manual-only and freshness passed. Fresh exact-head schema must be checked. No local execution, protected preview/API smoke, crawl, portal request, database mutation or production deployment.
