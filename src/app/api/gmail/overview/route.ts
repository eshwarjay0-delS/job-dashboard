import { NextResponse, after } from "next/server"
import { requireAuth, isAuthContext, jdFitScore, throttledEmptyReason, TRACKING_DAYS, type AccountIssue, type AuthContext } from "../_lib"
import { keptThreads } from "../_kept"
import { checkRateLimit } from "@/lib/rateLimit"
import { overviewOf, type Person, type Standing } from "@/lib/mail-overview"
import { findHabits, validDecision, type Decision } from "@/lib/mail-habits"
import { ignoreReason, validIgnoreRule, type IgnoreRule } from "@/lib/gmail-ignore"
import { isMyRecruiter, type RecruiterRule } from "@/lib/my-recruiters"
import { readRecruiters } from "@/lib/my-recruiters-store"
import { computedGet, computedSet, computedKey, fingerprint, COMPUTED_FRESH_MS, COMPUTED_STALE_MS } from "@/lib/computed-cache"

// GET /api/gmail/overview?account=<one inbox, or nothing for all>
// Overview with the dots connected (src/lib/mail-overview.ts): where every started application stands and what to do
// next about each, the few that matter most on top with the reasons said, a contact box for everyone who wrote, who is
// suggested for hiding (they keep writing and were never answered: src/lib/mail-habits.ts), and who is hidden already.
// It reads the kept copy of the mail and the person's own ignore rules. It calls no model and changes nothing: hiding
// and showing again go through /api/gmail/ignore-rules, the same rules the inbox's Tidy up keeps.
// Output { ok, kept, looked, nudgeAfterDays, nudgeKept, highlights, needsYou, goneQuiet, moving (each conversation with
//          `nudgeReady`), counts, people (each
//          with `hidden`), suggestHide: [{ name, email, account, count }], hidden: [{ account, kind, value }] }
//
// FAST (3 Dec 2026): this endpoint took 4–20 seconds and timed out on the
// phone, so the page fell back to a days-old saved copy showing zeroes.
// It now serves the kept copy only — it never fetches Gmail live inside
// the request (that live fetch was the 20-second path; the inbox sync fills
// the kept copy) — and it keeps the computed answer for a minute: a fresh
// entry answers with no reads at all, a stale one is served at once and
// refreshed in the background, and only a cold miss computes inline. The
// cache key carries the person's own rules, so a hide/show busts it at
// once instead of waiting out the minute.

type OverviewBody = {
  ok: true
  kept: boolean
  looked: { conversations: number; people: number; machines: number }
  nudgeAfterDays: number
  nudgeKept: boolean
  highlights: Array<Standing & { nudgeReady: boolean }>
  needsYou: Array<Standing & { nudgeReady: boolean }>
  goneQuiet: Array<Standing & { nudgeReady: boolean }>
  moving: Array<Standing & { nudgeReady: boolean }>
  counts: { closed: number; cold: number; lapsed: number }
  people: Array<Person & { hidden: boolean }>
  suggestHide: Array<{ name: string; email: string; account: string; count: number }>
  hidden: Array<{ account: string; kind: string; value: string }>
  issues: AccountIssue[]
  recruiters: RecruiterRule[]
}

function emptyOverview(): OverviewBody {
  return {
    ok: true, kept: false,
    looked: { conversations: 0, people: 0, machines: 0 },
    nudgeAfterDays: 4, nudgeKept: false,
    highlights: [], needsYou: [], goneQuiet: [], moving: [],
    counts: { closed: 0, cold: 0, lapsed: 0 },
    people: [], suggestHide: [], hidden: [], issues: [], recruiters: [],
  }
}

// The full read + compute, or null when there is no kept copy to compute
// from. `blocked` is the throttled-and-empty answer the UI must show as a
// reason instead of an empty section.
async function buildOverview(ctx: AuthContext, account: string, rules: IgnoreRule[], decisions: Decision[]): Promise<{ body: OverviewBody } | { blocked: string } | null> {
  const { data: { user } } = await ctx.supabase.auth.getUser()
  const [recruiters, kept] = await Promise.all([
    readRecruiters(ctx.userId),
    // Cache only: never a live Gmail fetch inside this request.
    keptThreads(ctx, TRACKING_DAYS),
  ])
  const blocked = throttledEmptyReason(kept)
  if (blocked) return { blocked }
  if (!kept.kept && kept.threads.length === 0) return null
  // All the mail is read whichever inbox is shown: someone answered from another inbox is answered, and how long he
  // waits before writing again is one habit, not one per inbox. Only what is shown is kept to the inbox chosen.
  const threads = kept.threads
  // His own addresses: every inbox he has connected, and the address he signs in with. A mail from one of his own
  // addresses to another is not a person who wrote to him.
  const mine = [...ctx.accounts.map(a => a.google_email), user?.email || ""].filter(Boolean)
  const now = Date.now()

  // How long he himself waits before writing again, and who he never answers: both from his own mail.
  const habits = findHabits(threads, mine, now, decisions, TRACKING_DAYS).habits
  const chase = habits.find(h => h.kind === "chase")
  // Hidden means what the inbox means by it: the same rules read the same way (a rule for one conversation first, and
  // "Bring it back" wins), so what he hid there is not put on top here and what he brought back is not left out.
  const hiddenBy = (inbox: string, email: string, threadId = "") => !!ignoreReason({ account: inbox, id: threadId, fromEmail: email }, rules)
  // How close each conversation is to the work he looks for: the same score the inbox shows.
  const fit = new Map<string, number>()
  for (const t of threads) {
    const latest = t.messages[t.messages.length - 1]
    const titled = [...t.messages].reverse().find(m => m.jobTitle)
    if (latest) fit.set(t.threadId, jdFitScore(titled?.jobTitle || "", latest.subject, latest.snippet).score)
  }

  const o = overviewOf(threads, mine, now, { nudgeAfterDays: chase?.days, fit: id => fit.get(id), hidden: hiddenBy, account, recruiter: email => isMyRecruiter(recruiters, email) })
  // His kept nudge is offered in the reply box only when the last word is his and the silence has reached the days
  // kept with it. Each conversation is told which it is, so the page never promises words that will not be there.
  const nudge = decisions.find(d => d.kind === "chase" && d.state === "on" && !!d.message)
  const ready = <T extends { lastMine: boolean; quietDays: number; action: string }>(s: T) => ({ ...s, nudgeReady: !!nudge && s.action !== "reply" && s.lastMine && s.quietDays >= (nudge.days || 1) })
  return {
    body: {
      ok: true, kept: kept.kept, ...o, issues: kept.issues,
      highlights: o.highlights.map(ready), needsYou: o.needsYou.map(ready), goneQuiet: o.goneQuiet.map(ready), moving: o.moving.map(ready),
      nudgeKept: !!nudge,
      recruiters,
      people: o.people.map(p => ({ ...p, hidden: hiddenBy(p.account, p.email) })),
      suggestHide: habits.filter(h => h.kind === "never_answered" && h.sender && h.state !== "off" && (!account || h.sender.account === account) && !hiddenBy(h.sender.account, h.sender.email))
        .map(h => ({ name: h.sender!.name, email: h.sender!.email, account: h.sender!.account, count: h.count })),
      hidden: rules.filter(r => r.action !== "allow" && (r.kind === "sender" || r.kind === "domain") && (!account || r.account === account)).map(r => ({ account: r.account, kind: r.kind, value: r.value })),
    },
  }
}

async function refreshOverview(ctx: AuthContext, account: string, rules: IgnoreRule[], decisions: Decision[], key: string): Promise<void> {
  try {
    const built = await buildOverview(ctx, account, rules, decisions)
    if (built && "body" in built) computedSet(key, built.body)
  } catch {
    /* the next request recomputes inline; a failed refresh never blocks an answer */
  }
}

export async function GET(req: Request) {
  try {
    const ctx = await requireAuth()
    if (!isAuthContext(ctx)) return NextResponse.json({ ok: false, error: ctx.error }, { status: ctx.status })
    const rl = checkRateLimit(`gmail-overview:${ctx.userId}`, { max: 20, windowMs: 60 * 1000 })
    if (!rl.ok) return NextResponse.json({ ok: false, error: "Too many requests" }, { status: 429 })

    const account = (new URL(req.url).searchParams.get("account") || "").trim().toLowerCase().slice(0, 200)
    const { data: { user } } = await ctx.supabase.auth.getUser()
    const storedRules = user?.user_metadata?.gmail_ignore_rules
    const rules: IgnoreRule[] = Array.isArray(storedRules) ? storedRules.filter(validIgnoreRule) : []
    const storedHabits = user?.user_metadata?.mail_habits
    const decisions = Array.isArray(storedHabits) ? storedHabits.filter(validDecision) : []

    const key = computedKey(["gmail-overview", ctx.userId, account, fingerprint({ rules, decisions })])
    const hit = computedGet<OverviewBody>(key)
    if (hit && hit.ageMs < COMPUTED_FRESH_MS) return NextResponse.json(hit.value)
    if (hit && hit.ageMs < COMPUTED_STALE_MS) {
      // Served at once; the refresh runs behind the answer.
      after(() => refreshOverview(ctx, account, rules, decisions, key))
      return NextResponse.json(hit.value)
    }

    const built = await buildOverview(ctx, account, rules, decisions)
    if (built && "blocked" in built) return NextResponse.json({ ok: false, error: built.blocked }, { status: 429 })
    if (built && "body" in built) {
      computedSet(key, built.body)
      return NextResponse.json(built.body)
    }
    // No kept copy and nothing to compute from: the last-known-good answer
    // stands, however old, rather than an empty section; only with no
    // answer at all does the page see an empty overview.
    if (hit) return NextResponse.json(hit.value)
    return NextResponse.json(emptyOverview())
  } catch (err) {
    console.error("gmail/overview error:", err)
    return NextResponse.json({ ok: false, error: "Your mail could not be looked through just now." }, { status: 500 })
  }
}
