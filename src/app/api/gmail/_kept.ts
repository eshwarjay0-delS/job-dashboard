// The copy of a person's job mail this app already keeps, read as it stands: no call to Gmail.
//
// The inbox list goes through fetchClassifiedThreads, which first asks Gmail what is new. That is right for a list and
// wrong for something asked many times in a row: a search is typed a letter at a time, and working out what a person
// keeps doing must not cost a Gmail sync each time the Follow-ups page opens. Both read the kept copy.

import { classifyEmail } from "@/lib/email-classifier"
import { snapshotThreads } from "@/lib/gmailSnapshot"
import { fetchClassifiedThreads, gmailCacheClient, readPages, TRACKING_DAYS, type AccountIssue, type AuthContext, type ClassifiedThread } from "./_lib"

// The same repair the list makes when the classifier has learned something since a thread was kept, here in memory only.
function reclassified(t: ClassifiedThread): ClassifiedThread {
  let changed = false
  const messages = t.messages.map(m => {
    const c = classifyEmail({ subject: m.subject, snippet: m.snippet, from: m.from })
    if (c.category === m.category) return m
    changed = true
    return { ...m, category: c.category, confidence: c.confidence, jobTitle: c.jobTitle, rate: c.rate, vendor: c.vendor, vendorDomain: c.vendorDomain }
  })
  return changed ? { ...t, messages } : t
}

/**
 * Kept conversations of the last `days`, newest first, from the connected and enabled inboxes only.
 * `kept: false` says there was no kept copy to read. With `fetchWhenEmpty` the ordinary fetch is then made once
 * (it also fills the copy); without it the answer is simply empty and the caller says what it could not look at.
 * `issues` carries what the fetch reported when it ran (empty when the kept copy served): callers must not report
 * an empty section as a clean empty read while issues say Gmail throttled the fetch.
 */
export async function keptThreads(ctx: AuthContext, days = TRACKING_DAYS, opts: { fetchWhenEmpty?: boolean } = {}): Promise<{ threads: ClassifiedThread[]; kept: boolean; issues: AccountIssue[] }> {
  const enabled = new Set(ctx.accounts.filter(a => a.gmail_enabled).map(a => a.google_email.toLowerCase()))
  if (!enabled.size) return { threads: [], kept: true, issues: [] }
  const span = Math.min(Math.max(Number(days) || TRACKING_DAYS, 1), TRACKING_DAYS)
  const cutoff = Date.now() - span * 86_400_000
  if (ctx.quotaFallback) {
    const page = await snapshotThreads(ctx.userId, { days: span })
    const threads = (page.threads as unknown as ClassifiedThread[])
      .filter(t => Array.isArray(t?.messages) && t.messages.length > 0 && enabled.has(String(t.accountEmail || "").toLowerCase()))
      .map(reclassified)
    return { threads, kept: true, issues: [] }
  }
  try {
    // The kept copy is read through the service-role client: in owner mode
    // the anon client runs as role `anon` with auth.uid() NULL, so the RLS
    // policy `auth.uid() = user_id` hides every row (see _lib.ts).
    // Pages in parallel, not one round trip per 500 rows: the kept mail is
    // ~2,000 rows, and the sequential loop was most of the wait on every
    // Gmail endpoint. Same rows, same order, capped at 3,000 as before.
    const db = gmailCacheClient(ctx.supabase)
    const rows = await readPages<{ data: unknown }>(async (offset, limit) => {
      const page = await db
        .from("mfit_gmail_threads")
        .select("data")
        .eq("user_id", ctx.userId)
        .gt("latest_ts", cutoff)
        .order("latest_ts", { ascending: false })
        .order("account_id").order("thread_id")
        .range(offset, offset + limit - 1)
      if (page.error) throw page.error
      return page.data || []
    }, { maxRows: 3000 })
    const threads = rows
      .map(r => r.data as ClassifiedThread)
      .filter(t => Array.isArray(t?.messages) && t.messages.length > 0 && enabled.has(String(t.accountEmail || "").toLowerCase()))
      .map(reclassified)
    if (threads.length) return { threads, kept: true, issues: [] }
  } catch { /* the tables are not there, or could not be read: said below */ }
  if (!opts.fetchWhenEmpty) return { threads: [], kept: false, issues: [] }
  const { threads, issues } = await fetchClassifiedThreads(ctx.userId, { days: Math.min(span, 30), max: 50 })
  return { threads, kept: false, issues }
}
