# WhatsApp swipe-reply refinement safety — Run 32, 29 November 2026

## Approval boundary
Accessible prior-context retrieval recovered the owner's 6 November correction: a failed swipe-reply refinement must preserve the previously delivered version, send no original or partial baseline, and explain the failure. Initial-JD offline fallback is a separate path and remains governed by explicit same-account Files/Library selection. This scoped retrieval did not establish access to every prior chat or recover the exact original wording.

## Current-master source finding
On production ancestor master `50e6eba7b75ddf28a67cf87a6895795e7c74c5e7`, `src/app/api/whatsapp/webhook/route.ts` had baseline-send branches inside `refine()` for provider exceptions/timeouts, incomplete/quality-held results, unreadable generated DOCX, and name/contact/employment-date verification failures. That behavior violated the recovered owner constraint.

## Narrow correction
PR #653 restacks only this behavior onto current master:
- Provider unavailable and failed/held/missing/identity-unsafe refinement paths now return text only.
- The refine-only baseline-send helper was removed.
- Existing completion and identity gates remain before a successful document send.
- A source-contract regression is added to `scripts/tests/whatsapp-resume-contract.test.mjs`, which is already included in full CI and the WhatsApp recovery workflow.

Code commit: `91f980f1972ad9c99a5dc72bee6004c923bf8228`.
Test commit: `e4f1ef6a55740b77a8ec6fc3d6234a0e42020abb`.
PR: https://github.com/eshwarjay0-delS/job-dashboard/pull/653

## Validation status
- Remote exact-head full CI `46214577299`: IN PROGRESS at the last check.
- WhatsApp recovery regression `46214577266`: IN PROGRESS.
- Kompas baseline `46214577300`: SUCCESS.
- No canonical checkout/dependencies or local test/build execution is available in this scheduled runtime. Remote CI is the pending evidence.
- PR remains DRAFT; no protected preview, merge, production deployment, model call, R2 write, WhatsApp send or handset acceptance occurred.

## Remaining gap
Issue #201's durable refinement-recovery job—exact request/source snapshot, idempotency, safe retry and signed Meta delivery reconciliation—has not been implemented by this slice. No automatic retry is promised. The 17 October 2026 17:28 Chicago incident remains unverified: the exact input/output DOCX, per-run R2 object/version, webhook correlation, Meta outbound ID and signed delivered/read receipt are missing. Do not replay or resend the historical request.
