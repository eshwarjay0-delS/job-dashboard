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
