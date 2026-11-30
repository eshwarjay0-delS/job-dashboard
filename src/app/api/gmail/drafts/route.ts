import { NextResponse } from "next/server"
import { requireAuth, isAuthContext } from "../_lib"
import { getGoogleWorkspaceAccessToken, listGoogleWorkspaceAccounts } from "@/lib/googleWorkspace"
import { parseRetryAfterSeconds } from "@/lib/gmail-retry-after"
import { checkRateLimit } from "@/lib/rateLimit"

export const runtime = "nodejs"
export const maxDuration = 60

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me"

interface DraftStub { id: string; message: { id: string; threadId: string } }
interface DraftFull {
  id: string
  message: {
    id: string
    threadId: string
    snippet: string
    payload?: { headers: Array<{ name: string; value: string }> }
  }
}

function header(headers: Array<{ name: string; value: string }> | undefined, name: string): string {
  return headers?.find(h => h.name.toLowerCase() === name.toLowerCase())?.value || ""
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/gmail/drafts — the user's Gmail drafts across connected accounts.
// This is the "I started it, I haven't sent it" pile: RTR replies, rate
// confirmations, follow-ups waiting for his tap.
// ─────────────────────────────────────────────────────────────────────────────
export async function GET() {
  try {
    const ctx = await requireAuth()
    if (!isAuthContext(ctx)) {
      return NextResponse.json({ ok: false, error: ctx.error }, { status: ctx.status })
    }
    const rl = checkRateLimit(`gmail-drafts:${ctx.userId}`, { max: 10, windowMs: 60 * 1000 })
    if (!rl.ok) return NextResponse.json({ ok: false, error: "Too many requests" }, { status: 429 })

    if (ctx.quotaFallback) {
      return NextResponse.json({ ok: true, count: 0, drafts: [], ...(ctx.quotaFallback.notice ? { snapshotNotice: ctx.quotaFallback.notice } : {}) })
    }
    const accounts = await listGoogleWorkspaceAccounts(ctx.userId)
    const enabled = accounts.filter(a => a.gmail_enabled)
    const drafts: Array<{
      id: string; threadId: string; account: string
      to: string; subject: string; snippet: string
    }> = []
    // This route reads Gmail directly (drafts are not in the classified-thread
    // cache), so it has no sync gate to hide behind. A throttled account is
    // not "no drafts": record it, and answer 429 with a real Retry-After so
    // the client shows its saved drafts instead of an empty list. Other
    // failures (an expired token, ...) keep the old behaviour: the account
    // just contributes nothing.
    let throttled = false
    let retryAfterSec = 60

    for (const acct of enabled) {
      let token: string | null = null
      try {
        token = await getGoogleWorkspaceAccessToken(ctx.userId, acct.id)
      } catch { continue }
      if (!token) continue

      let list: { drafts?: DraftStub[] }
      try {
        const res = await fetch(`${GMAIL_API}/drafts?maxResults=20`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!res.ok) {
          let throttleReason = res.status === 429
          if (!throttleReason) {
            try {
              const body = await res.json()
              const reason = body?.error?.errors?.[0]?.reason || ""
              throttleReason = reason === "rateLimitExceeded" || reason === "userRateLimitExceeded" || reason === "quotaExceeded"
            } catch { /* not JSON: not a throttle we can name */ }
          }
          if (throttleReason) {
            throttled = true
            const parsed = parseRetryAfterSeconds(res.headers.get("Retry-After"))
            if (parsed !== null) retryAfterSec = Math.min(Math.max(parsed, 1), 3600)
          }
          continue
        }
        list = await res.json()
      } catch { continue }

      for (const stub of list.drafts || []) {
        try {
          const res = await fetch(
            `${GMAIL_API}/drafts/${stub.id}?format=metadata&metadataHeaders=To&metadataHeaders=Subject`,
            { headers: { Authorization: `Bearer ${token}` } },
          )
          if (!res.ok) continue
          const full = (await res.json()) as DraftFull
          const headers = full.message.payload?.headers
          drafts.push({
            id: full.id,
            threadId: full.message.threadId,
            account: acct.google_email,
            to: header(headers, "To"),
            subject: header(headers, "Subject") || "(no subject)",
            snippet: full.message.snippet || "",
          })
        } catch { /* one bad draft shouldn't kill the list */ }
      }
    }

    if (throttled) {
      return NextResponse.json({ ok: false, error: "RATE_LIMIT: Gmail allows only so many reads a minute and asked for a pause. Your saved drafts are still on this device." }, { status: 429, headers: { "Retry-After": String(retryAfterSec) } })
    }

    return NextResponse.json({ ok: true, count: drafts.length, drafts })
  } catch (err) {
    console.error("gmail/drafts error:", err)
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 })
  }
}
