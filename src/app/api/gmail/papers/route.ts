// GET /api/gmail/papers?account=<one inbox, or nothing for all>
// The conversations that carry an RTR (right to represent) or a rate confirmation, for the inbox's "RTR and rate" filter:
// what they wrote in their own sentence, a form they named, whether he has answered since, who sent it, and everyone
// else in the conversation with how to reach them. Someone on his recruiter list is marked as his recruiter.
// -> { ok, kept, papers: [...], waiting, answered }. Reads the kept copy of the mail; calls no model; changes nothing.
import { NextResponse, after } from "next/server"
import { requireAuth, isAuthContext, throttledEmptyReason, TRACKING_DAYS, type AccountIssue, type AuthContext } from "../_lib"
import { keptThreads } from "../_kept"
import { checkRateLimit } from "@/lib/rateLimit"
import { papersOf, type Paper } from "@/lib/mail-papers"
import { ignoreReason, validIgnoreRule, type IgnoreRule } from "@/lib/gmail-ignore"
import { isMyRecruiter } from "@/lib/my-recruiters"
import { readRecruiters } from "@/lib/my-recruiters-store"
import { computedGet, computedSet, computedKey, fingerprint, COMPUTED_FRESH_MS, COMPUTED_STALE_MS } from "@/lib/computed-cache"

export const dynamic = "force-dynamic"

// FAST (3 Dec 2026): this endpoint took 8+ seconds — the inbox's RTR and
// rate filter sat on "Looking for RTRs and rate confirmations…" until it
// gave up. Same treatment as /api/gmail/overview: serve the kept copy
// only (no live Gmail fetch inside the request), and keep the computed
// answer for a minute — fresh answers at once, stale ones served at once
// and refreshed in the background. The cache key carries the person's own
// ignore rules, so a hide/show busts it at once.

type PapersBody = {
  ok: true
  kept: boolean
  papers: Paper[]
  waiting: number
  answered: number
  issues: AccountIssue[]
}

function emptyPapers(): PapersBody {
  return { ok: true, kept: false, papers: [], waiting: 0, answered: 0, issues: [] }
}

// The full read + compute, or null when there is no kept copy to compute
// from. `blocked` is the throttled-and-empty answer the UI must show as a
// reason instead of an empty section.
async function buildPapers(ctx: AuthContext, account: string, rules: IgnoreRule[]): Promise<{ body: PapersBody } | { blocked: string } | null> {
  const { data: { user } } = await ctx.supabase.auth.getUser()
  const [kept, recruiters] = await Promise.all([
    // Cache only: never a live Gmail fetch inside this request.
    keptThreads(ctx, TRACKING_DAYS),
    readRecruiters(ctx.userId),
  ])
  // A read that had no kept copy and came back throttled is not "no RTRs":
  // say so, so the section shows why instead of an empty state.
  const blocked = throttledEmptyReason(kept)
  if (blocked) return { blocked }
  if (!kept.kept && kept.threads.length === 0) return null
  const mine = [...ctx.accounts.map(a => a.google_email), user?.email || ""].filter(Boolean)
  const out = papersOf(kept.threads, mine, {
    account, recruiter: email => isMyRecruiter(recruiters, email),
    hidden: (inbox, email, threadId) => !!ignoreReason({ account: inbox, id: threadId, fromEmail: email }, rules),
  })
  return { body: { ok: true, kept: kept.kept, ...out, issues: kept.issues } }
}

async function refreshPapers(ctx: AuthContext, account: string, rules: IgnoreRule[], key: string): Promise<void> {
  try {
    const built = await buildPapers(ctx, account, rules)
    if (built && "body" in built) computedSet(key, built.body)
  } catch {
    /* the next request recomputes inline; a failed refresh never blocks an answer */
  }
}

export async function GET(req: Request) {
  try {
    const ctx = await requireAuth()
    if (!isAuthContext(ctx)) return NextResponse.json({ ok: false, error: ctx.error }, { status: ctx.status })
    if (!checkRateLimit(`gmail-papers:${ctx.userId}`, { max: 30, windowMs: 60_000 }).ok) return NextResponse.json({ ok: false, error: "Too many requests" }, { status: 429 })
    const account = (new URL(req.url).searchParams.get("account") || "").trim().toLowerCase().slice(0, 200)
    const { data: { user } } = await ctx.supabase.auth.getUser()
    const stored = user?.user_metadata?.gmail_ignore_rules
    const rules: IgnoreRule[] = Array.isArray(stored) ? stored.filter(validIgnoreRule) : []

    const key = computedKey(["gmail-papers", ctx.userId, account, fingerprint(rules)])
    const hit = computedGet<PapersBody>(key)
    if (hit && hit.ageMs < COMPUTED_FRESH_MS) return NextResponse.json(hit.value, { headers: { "Cache-Control": "private, no-store" } })
    if (hit && hit.ageMs < COMPUTED_STALE_MS) {
      // Served at once; the refresh runs behind the answer.
      after(() => refreshPapers(ctx, account, rules, key))
      return NextResponse.json(hit.value, { headers: { "Cache-Control": "private, no-store" } })
    }

    const built = await buildPapers(ctx, account, rules)
    if (built && "blocked" in built) return NextResponse.json({ ok: false, error: built.blocked }, { status: 429 })
    if (built && "body" in built) {
      computedSet(key, built.body)
      return NextResponse.json(built.body, { headers: { "Cache-Control": "private, no-store" } })
    }
    // No kept copy and nothing to compute from: the last-known-good answer
    // stands, however old, rather than an empty section; only with no
    // answer at all does the page see an empty list.
    if (hit) return NextResponse.json(hit.value, { headers: { "Cache-Control": "private, no-store" } })
    return NextResponse.json(emptyPapers(), { headers: { "Cache-Control": "private, no-store" } })
  } catch (err) {
    console.error("gmail/papers error:", err)
    return NextResponse.json({ ok: false, error: "Your mail could not be looked through just now." }, { status: 500 })
  }
}
