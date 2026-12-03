import { NextResponse } from "next/server"
import { requireAuth, isAuthContext, fetchClassifiedThreads, threadsToMails, TRACKING_DAYS } from "../_lib"
import { checkRateLimit } from "@/lib/rateLimit"
import { filterMailsByStage, normalizeStageParam } from "@/lib/mail-stage-filter"

// GET /api/gmail/threads — classified inbox threads shaped as Mail[]
// ?stage=rtr|rate|invite|offer|applied|rejected|followup|pending narrows to
// that stage ("interview" is accepted for "invite"). Without it the full
// list is returned, as before. `total` is the unfiltered count, so a
// filtered view can still say how many threads there are in all.
export async function GET(req: Request) {
  try {
    const ctx = await requireAuth()
    if (!isAuthContext(ctx)) {
      return NextResponse.json({ ok: false, error: ctx.error }, { status: ctx.status })
    }

    const rl = checkRateLimit(`gmail-threads:${ctx.userId}`, { max: 10, windowMs: 60 * 1000 })
    if (!rl.ok) {
      return NextResponse.json({ ok: false, error: "Too many requests" }, { status: 429 })
    }

    const url = new URL(req.url)
    const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 30, 1), TRACKING_DAYS)
    const max = Math.min(Math.max(Number(url.searchParams.get("max")) || 50, 1), 100)
    const offset = Math.min(Math.max(Number(url.searchParams.get("offset")) || 0, 0), 10000)
    const fresh = url.searchParams.get("fresh") === "1"
    const stage = normalizeStageParam(url.searchParams.get("stage"))

    const { threads, issues, snapshotNotice } = await fetchClassifiedThreads(ctx.userId, { days, max, offset }, { force: fresh })
    const mails = threadsToMails(threads)
    // A stage filter actually filters: the parameter used to be ignored and
    // the same unfiltered list came back, so no view could narrow to RTRs
    // or interviews. A filtered view returns every match in the window
    // (the `max` cap is for the unfiltered list, not for a narrowed one).
    const shown = stage ? filterMailsByStage(mails, stage).slice(0, 500) : mails

    return NextResponse.json({ ok: true, count: shown.length, total: mails.length, ...(stage ? { stage } : {}), mails: shown, issues, ...(snapshotNotice ? { snapshotNotice } : {}) })
  } catch (err) {
    console.error("gmail/threads error:", err)
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 })
  }
}
