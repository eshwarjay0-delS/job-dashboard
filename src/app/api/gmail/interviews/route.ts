import { NextResponse, after } from "next/server"
import { requireAuth, isAuthContext, threadsToInterviews, enrichInterviewEvidence, scheduleInterviewDiscovery, TRACKING_DAYS } from "../_lib"
import { keptThreads } from "../_kept"
import { checkRateLimit } from "@/lib/rateLimit"

// GET /api/gmail/interviews — interviews parsed from Interview Request emails, shaped as Interview[]
//
// Reads the same kept copy the interview board reads (owner, 22 Oct 2026: the
// counts on this page disagreed with the board and every visit loaded from
// scratch). The kept copy answers at once; the .ics evidence catch-up only
// touches old rows that predate the signal, and live discovery for threads
// the copy missed runs in the background — a newly found interview appears
// on the next quiet refresh instead of blocking this one.
//
// FAST (3 Dec 2026): this endpoint took 20 seconds at 90 days and timed
// out, so the Interviews page showed 0 in every bucket. The .ics evidence
// catch-up ran inline (live thread fetches, batched with sleeps) and the
// read fell back to a live Gmail fetch when the kept copy was empty. Both
// now run behind the answer: the kept copy answers at once, the catch-up
// runs in the background and persists what it learns, and the read never
// fetches Gmail live inside the request.
const enrichAt = new Map<string, number>()
const ENRICH_EVERY_MS = 10 * 60 * 1000

export async function GET(req: Request) {
  try {
    const ctx = await requireAuth()
    if (!isAuthContext(ctx)) {
      return NextResponse.json({ ok: false, error: ctx.error }, { status: ctx.status })
    }

    const rl = checkRateLimit(`gmail-interviews:${ctx.userId}`, { max: 30, windowMs: 60 * 1000 })
    if (!rl.ok) {
      return NextResponse.json({ ok: false, error: "Too many requests" }, { status: 429 })
    }

    const url = new URL(req.url)
    const days = Math.min(Math.max(Number(url.searchParams.get("days")) || TRACKING_DAYS, 1), TRACKING_DAYS)

    // Cache only: never a live Gmail fetch inside this request.
    const kept = await keptThreads(ctx, days)
    if (ctx.quotaFallback) {
      const interviews = threadsToInterviews(kept.threads)
      return NextResponse.json({ ok: true, count: interviews.length, interviews, ...(ctx.quotaFallback.notice ? { snapshotNotice: ctx.quotaFallback.notice } : {}) })
    }
    const interviews = threadsToInterviews(kept.threads)
    // The .ics catch-up behind the answer, at most once per 10 minutes:
    // it heals the kept copy, so the next load has the evidence. When
    // every cached thread already carries the signal it returns at once
    // without touching Gmail at all.
    const now = Date.now()
    if (now - (enrichAt.get(ctx.userId) || 0) >= ENRICH_EVERY_MS) {
      enrichAt.set(ctx.userId, now)
      after(() => enrichInterviewEvidence(ctx.userId, kept.threads).catch(() => {}))
    }
    scheduleInterviewDiscovery(ctx.userId, kept.threads)

    return NextResponse.json({ ok: true, count: interviews.length, interviews, issues: kept.issues })
  } catch (err) {
    console.error("gmail/interviews error:", err)
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 })
  }
}
