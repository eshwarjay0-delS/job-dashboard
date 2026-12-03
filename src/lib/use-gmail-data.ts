"use client"

import { useState, useEffect, useCallback } from "react"
import { createClient } from "@/lib/supabase/client"
import type { Mail, App, Interview, Step } from "@/app/dashboard/_suite/sample"

// ── Shared Gmail data hook ──────────────────────────────────────────────────
// Fetches real classified Gmail data from /api/gmail/* routes.
// Returns data shaped exactly like the _suite/sample.ts interfaces so pages
// can swap the mock import for this hook without touching their UI.

interface GmailData {
  mails: Mail[]
  applications: App[]
  interviews: Interview[]
  steps: Step[]
  unfollowed: Array<{ id: string; domain: string; company_name: string; reason: string }>
  drafts: Array<{ id: string; threadId: string; account: string; to: string; subject: string; snippet: string }>
  radar: Array<{ threadId: string; account: string; to: string; subject: string; snippet: string; daysWaiting: number; jobTitle: string; vendor: string; eligibility: string; dueAt: number; lastSentAt: number; lastInboundAt: number | null; claim: { claimed: boolean; claimedAt: number | null } | 'unknown' }>
  issues: Array<{ account: string; reason: string; retryAfterSec?: number }>
  loading: boolean
  connected: boolean
  error: string | null
  snapshotNotice: string | null
  /** True when what is on screen is a saved copy, not a fresh load — a load failed and the snapshot stood in. */
  stale: boolean
  /** When the saved copy shown (stale or painted from the device snapshot) was saved, or null for a fresh load. */
  snapshotAt: number | null
  refresh: () => void
  /** When the shared copy was last checked (Date.now()), null before the first load. Drives the "Live" indicator. */
  updatedAt: number | null
}

async function getJSON<T>(url: string): Promise<{ data: T | null; error: string | null }> {
  try {
    const res = await fetch(url)
    const body = await res.json().catch(() => ({}))
    if (!res.ok || body.ok === false) {
      return { data: null, error: body.error || `Request failed (${res.status})` }
    }
    return { data: (body as T), error: null }
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : "Network error" }
  }
}

// ── One copy of the mail data for the whole open app ────────────────────────
// Inbox, Today, Interviews, My Jobs and Follow-ups show the same mail. Each used to load it on its own: open one page,
// then another, and the second asked the server for all of it again (eight requests) before it settled (14 Oct 2026:
// "zero lags towards any place in the whole web app"). Now the open app keeps one copy. A page opened within FRESH_MS
// of the last load shows it at once and asks nothing; an older copy is shown at once and checked quietly behind it;
// pages that open together share one load. Refresh, the two-minute pulse and coming back to the tab still ask the
// server, which only asks Gmail for what is new.
const FRESH_MS = 15_000
const PULSE_MS = 120_000

type Loaded = Omit<GmailData, "loading" | "refresh" | "updatedAt">
const EMPTY: Loaded = {
  mails: [], applications: [], interviews: [], steps: [], unfollowed: [], drafts: [], radar: [], issues: [],
  connected: false, error: null, snapshotNotice: null, stale: false, snapshotAt: null,
}

let shared: { userKey: string; data: Loaded; at: number } | null = null
let inflight: { userKey: string | null; promise: Promise<Loaded> } | null = null
let generation = 0
// The server's Retry-After, honoured on this device: while it holds, the
// pulse does not ask the server for anything. A manual refresh still goes
// through — tapping refresh is his word to retry.
let throttledUntil = 0
const listeners = new Set<(d: Loaded) => void>()

// ── Instant copy on this device ─────────────────────────────────────────────
// The last good copy lives in localStorage, so a page paints with mail at once even after a reload, exactly how the
// Gmail app feels. It is kept under the signed-in person's id: until 14 Oct 2026 it was one copy per browser that
// signing out left behind, so the next person to sign in on that browser would have seen the last person's mail.
const SNAPSHOT_PREFIX = "mfit:gmail-snapshot:"

interface Snapshot {
  mails: Mail[]
  applications: App[]
  interviews: Interview[]
  steps?: Step[]
  unfollowed?: GmailData["unfollowed"]
  drafts: GmailData["drafts"]
  radar: GmailData["radar"]
  issues: GmailData["issues"]
  savedAt: number
}

async function snapshotKey(): Promise<string | null> {
  try {
    const { data } = await createClient().auth.getSession()
    const id = data.session?.user?.id
    return id ? `${SNAPSHOT_PREFIX}v2:${id}` : null
  } catch {
    return null
  }
}

function readSnapshot(key: string): Snapshot | null {
  try {
    localStorage.removeItem(`${SNAPSHOT_PREFIX}v1`) // the old copy, kept for whoever was signed in
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const s = JSON.parse(raw) as Snapshot
    if (!s || !Array.isArray(s.mails)) return null
    return s
  } catch {
    return null
  }
}

function writeSnapshot(key: string, s: Snapshot): void {
  try {
    localStorage.setItem(key, JSON.stringify(s))
  } catch {
    /* storage full or unavailable — the live load still works */
  }
}

/** Clear the in-memory mail before another authenticated account is shown. Keep per-user snapshots on account switch. */
export function resetGmailDataForAccountSwitch(): void {
  generation++
  shared = null
  inflight = null
  listeners.forEach(hear => hear(EMPTY))
}

/** Reload for the account that Supabase currently confirms. */
export function refreshGmailDataForCurrentAccount(): void {
  const gen = generation
  void (async () => {
    const key = await snapshotKey()
    if (gen !== generation) return
    const currentKey = await snapshotKey()
    if (gen !== generation || currentKey !== key) return
    const snap = key ? readSnapshot(key) : null
    if (gen !== generation) return
    if (key && snap && snap.mails.length) {
      listeners.forEach(hear => hear({
        ...EMPTY, connected: true,
        mails: snap.mails, applications: snap.applications || [], interviews: snap.interviews || [],
        steps: snap.steps || [], unfollowed: snap.unfollowed || [], drafts: snap.drafts || [],
        radar: snap.radar || [], issues: snap.issues || [],
        stale: true, snapshotAt: snap.savedAt,
      }))
    }
    if (gen === generation && currentKey === key) void loadShared(false)
  })()
}

/** Signing out forgets the mail kept in this tab and on this device. */
export function forgetGmailData(): void {
  resetGmailDataForAccountSwitch()
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(SNAPSHOT_PREFIX)) localStorage.removeItem(k)
  } catch { /* storage unavailable: nothing was kept */ }
}

async function fetchAll(force: boolean, expectedUserKey: string | null): Promise<Loaded> {
  // Check the Gmail connection first.
  const status = await getJSON<{ connected: boolean; reason?: string; snapshotNotice?: string | null }>("/api/gmail-sync")
  if (!status.data) {
    // The check itself failed (a dropped connection, a server hiccup): keep what is on screen and say why.
    const msg = `Couldn't check Gmail just now: ${status.error}. Tap refresh to retry.`
    const previous = expectedUserKey && shared?.userKey === expectedUserKey ? shared.data : null
    return previous ? { ...previous, error: msg } : { ...EMPTY, error: msg }
  }
  if (status.data.snapshotNotice && !status.data.connected) {
    return { ...EMPTY, snapshotNotice: status.data.snapshotNotice, error: null }
  }
  if (!status.data.connected) {
    // Say WHY, not just "not connected".
    const reason = status.data.reason
    return {
      ...EMPTY,
      error: reason === "not_logged_in"
        ? "You're not signed in to MarketFit in this browser — sign in, then your connected Gmail accounts will show up."
        : reason ? `Gmail check failed: ${reason}` : null,
    }
  }

  const [threadsRes, trackerRes, interviewsRes, stepsRes, unfollowedRes, draftsRes, radarRes] =
    await Promise.all([
      getJSON<{ mails: Mail[]; issues?: GmailData["issues"]; snapshotNotice?: string | null }>(`/api/gmail/threads?days=30&max=50${force ? "&fresh=1" : ""}`),
      getJSON<{ applications: App[]; issues?: GmailData["issues"] }>("/api/gmail/tracker?days=60"),
      getJSON<{ interviews: Interview[]; issues?: GmailData["issues"] }>("/api/gmail/interviews?days=90"),
      getJSON<{ steps: Step[]; issues?: GmailData["issues"] }>("/api/gmail/workflow-steps"),
      getJSON<{ domains: GmailData["unfollowed"] }>("/api/gmail/unfollowed"),
      getJSON<{ drafts: GmailData["drafts"] }>("/api/gmail/drafts"),
      getJSON<{ radar: GmailData["radar"]; issues?: GmailData["issues"] }>("/api/gmail/followup-radar"),
    ])

  const data: Loaded = {
    mails: threadsRes.data?.mails || [],
    issues: threadsRes.data?.issues || [],
    applications: trackerRes.data?.applications || [],
    interviews: interviewsRes.data?.interviews || [],
    steps: stepsRes.data?.steps || [],
    unfollowed: unfollowedRes.data?.domains || [],
    drafts: draftsRes.data?.drafts || [],
    radar: radarRes.data?.radar || [],
    connected: true,
    error: null,
    snapshotNotice: status.data.snapshotNotice || threadsRes.data?.snapshotNotice || null,
    stale: false,
    snapshotAt: null,
  }

  // Surface the first real failure instead of showing a silent empty inbox.
  // interviewsRes.error belongs here: a failed interviews load used to
  // silently become [] ("0 interviews") with no error anywhere.
  const firstErr = threadsRes.error || interviewsRes.error || draftsRes.error || radarRes.error
  if (data.snapshotNotice) {
    data.error = null
  } else if (data.issues.length > 0 && data.mails.length === 0) {
    const throttled = data.issues.some(i => /throttling|wait .* refresh/i.test(i.reason))
    data.error =
      `Couldn't read ${data.issues.length === 1 ? "this account" : "these accounts"}: ` +
      data.issues.map(i => `${i.account} — ${i.reason}`).join(" ") +
      (throttled
        ? ` Just wait a couple of minutes and tap refresh.`
        : ` Reconnect ${data.issues.length === 1 ? "it" : "them"} on the connections page, then refresh.`)
  } else if (firstErr && data.mails.length === 0) {
    data.error = `Couldn't read your Gmail just now: ${firstErr}. Tap refresh to retry.`
  }

  // Honour the server's Retry-After: the pulse holds until it expires
  // instead of asking the server again while Google is throttling us.
  const retryAfterSec = Math.max(0, ...data.issues.map(i => i.retryAfterSec || 0))
  if (retryAfterSec > 0) throttledUntil = Date.now() + retryAfterSec * 1000

  // Last-known-good fallback: a load that came back empty while a failure
  // was reported must not wipe out the mail already on screen. Serve the
  // saved copy, marked stale with its saved time, instead of publishing [].
  // The saved copy is never overwritten by a failed load (see the write
  // below): only a load that actually returned mail may replace it.
  const loadFailed = !!firstErr || data.issues.length > 0
  if (data.mails.length === 0 && loadFailed) {
    const key = await snapshotKey()
    const snap = key && key === expectedUserKey ? readSnapshot(key) : null
    if (snap && snap.mails.length > 0) {
      return {
        ...EMPTY, connected: true,
        mails: snap.mails, applications: snap.applications || [], interviews: snap.interviews || [],
        steps: snap.steps || [], unfollowed: snap.unfollowed || [], drafts: snap.drafts || [],
        radar: snap.radar || [], issues: data.issues,
        error: data.error || "Couldn't read your Gmail just now. Showing your saved copy.",
        snapshotNotice: data.snapshotNotice,
        stale: true, snapshotAt: snap.savedAt,
      }
    }
  }

  // Save the fresh copy so the next page opens instantly, even after a reload.
  // Only a load that actually returned mail may write: a section whose
  // request failed keeps its saved copy instead of being overwritten empty.
  // (A section that loaded fine replaces its copy even when legitimately empty.)
  if ((threadsRes.data?.mails?.length ?? 0) > 0) {
    const key = await snapshotKey()
    if (key && key === expectedUserKey) {
      const prev = readSnapshot(key)
      writeSnapshot(key, {
        mails: data.mails,
        applications: trackerRes.error ? (prev?.applications || []) : data.applications,
        interviews: interviewsRes.error ? (prev?.interviews || []) : data.interviews,
        steps: stepsRes.error ? (prev?.steps || []) : data.steps,
        unfollowed: unfollowedRes.error ? (prev?.unfollowed || []) : data.unfollowed,
        drafts: draftsRes.error ? (prev?.drafts || []) : data.drafts,
        radar: radarRes.error ? (prev?.radar || []) : data.radar,
        issues: data.issues, savedAt: Date.now(),
      })
    }
  }
  // Per-section last-known-good: a section whose request failed — or came
  // back empty while reporting issues — is filled from the saved copy when
  // one exists, and marked stale. A throttled interviews/tracker/radar load
  // shows the saved list instead of a silent zero. A section that loaded
  // fine keeps its fresh data even when legitimately empty, and a partial
  // load keeps its fresh rows. (The write above already ran on fresh values
  // only, so substituting here never re-saves the fallback as fresh.)
  if (!data.snapshotNotice) {
    const sectionFailed = (res: { error: string | null; data: { issues?: GmailData["issues"] } | null }, empty: boolean) =>
      !!res.error || (empty && (res.data?.issues?.length ?? 0) > 0)
    const failed = {
      applications: sectionFailed(trackerRes, data.applications.length === 0),
      interviews: sectionFailed(interviewsRes, data.interviews.length === 0),
      steps: sectionFailed(stepsRes, data.steps.length === 0),
      drafts: !!draftsRes.error,
      radar: sectionFailed(radarRes, data.radar.length === 0),
    }
    const labels: Record<keyof typeof failed, string> = {
      applications: "your jobs", interviews: "interviews", steps: "follow-up steps",
      drafts: "drafts", radar: "follow-up radar",
    }
    const reasons: Record<keyof typeof failed, string> = {
      applications: trackerRes.error || trackerRes.data?.issues?.map(i => i.reason).join(" ") || "",
      interviews: interviewsRes.error || interviewsRes.data?.issues?.map(i => i.reason).join(" ") || "",
      steps: stepsRes.error || stepsRes.data?.issues?.map(i => i.reason).join(" ") || "",
      drafts: draftsRes.error || "",
      radar: radarRes.error || radarRes.data?.issues?.map(i => i.reason).join(" ") || "",
    }
    const anyFailed = (Object.keys(failed) as Array<keyof typeof failed>).some(k => failed[k])
    if (anyFailed) {
      const key = await snapshotKey()
      const snap = key && key === expectedUserKey ? readSnapshot(key) : null
      const notes: string[] = []
      const when = snap ? new Date(snap.savedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""
      const fill = <T,>(flag: boolean, current: T[], saved: T[] | undefined, label: string, reason: string): T[] => {
        if (!flag || current.length > 0) return current
        if (saved?.length) {
          notes.push(`Couldn't read ${label} just now. Showing your saved copy from ${when}.`)
          return [...saved]
        }
        notes.push(`Couldn't read ${label} just now${reason ? `: ${reason}` : "."}`)
        return current
      }
      if (snap) {
        data.applications = fill(failed.applications, data.applications, snap.applications, labels.applications, reasons.applications)
        data.interviews = fill(failed.interviews, data.interviews, snap.interviews, labels.interviews, reasons.interviews)
        data.steps = fill(failed.steps, data.steps, snap.steps, labels.steps, reasons.steps)
        data.drafts = fill(failed.drafts, data.drafts, snap.drafts, labels.drafts, reasons.drafts)
        data.radar = fill(failed.radar, data.radar, snap.radar, labels.radar, reasons.radar)
        if (notes.some(n => n.includes("saved copy"))) { data.stale = true; data.snapshotAt = snap.savedAt }
      } else {
        // No saved copy to fall back to: say plainly which sections failed
        // instead of showing silent zeroes.
        for (const k of Object.keys(failed) as Array<keyof typeof failed>) {
          if (failed[k]) notes.push(`Couldn't read ${labels[k]} just now${reasons[k] ? `: ${reasons[k]}` : "."}`)
        }
      }
      if (notes.length && !data.error) data.error = notes.join(" ")
    }
  }
  return data
}

// One load at a time for the whole app; whoever asks while it runs gets the same answer. A forced refresh starts its
// own. An answer that arrives after signing out is dropped.
async function loadShared(force: boolean): Promise<Loaded> {
  const userKey = await snapshotKey()
  if (inflight && inflight.userKey === userKey && !force) return inflight.promise
  if (!force && userKey && shared?.userKey === userKey && Date.now() - shared.at < FRESH_MS) return shared.data
  // While a server Retry-After holds, serve the copy already on screen and
  // ask for nothing. A forced refresh (his tap) bypasses the hold.
  if (!force && userKey && shared?.userKey === userKey && Date.now() < throttledUntil) return shared.data
  const gen = generation
  const p = fetchAll(force, userKey).then(async data => {
    const currentUserKey = await snapshotKey()
    if (gen === generation && currentUserKey === userKey) {
      // A load that came back empty with an error must not clobber the copy
      // already on screen (e.g. the device snapshot was missing, so fetchAll
      // had nothing to fall back to). Keep the old copy, keep its age, and
      // carry the new error on it so the UI can say the refresh failed.
      if (data.mails.length === 0 && data.error && userKey && shared?.userKey === userKey && shared.data.mails.length > 0) {
        const kept: Loaded = { ...shared.data, error: data.error, stale: true, snapshotAt: shared.data.snapshotAt ?? shared.at }
        shared = { userKey, data: kept, at: shared.at }
        listeners.forEach(hear => hear(kept))
        return kept
      }
      // A stale saved copy must not be stamped as checked "now": updatedAt
      // drives the "Live" pill, and stamping a saved copy with Date.now()
      // made the inbox claim "Live · just now" while showing days-old mail.
      // Stamp the copy's own time instead, so the pill falls back to
      // "Updated {when}" once the copy is over an hour old.
      const at = data.stale ? (data.snapshotAt ?? Date.now()) : Date.now()
      shared = userKey ? { userKey, data, at } : null
      listeners.forEach(hear => hear(data))
    }
    return data
  })
  inflight = { userKey, promise: p }
  p.finally(() => { if (inflight?.promise === p) inflight = null }).catch(() => {})
  return p
}

export function useGmailData(): GmailData {
  const [data, setData] = useState<Loaded>(EMPTY)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)

  // Every page showing mail hears the active account's load; a reset clears stale mail immediately.
  useEffect(() => {
    const hear = (d: Loaded) => { setData(d); setUpdatedAt(shared?.at ?? null); setLoading(false) }
    listeners.add(hear)
    return () => { listeners.delete(hear) }
  }, [])

  // On opening: only reuse an in-memory copy whose key matches this signed-in user, else the same user's device copy.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const key = await snapshotKey()
      if (cancelled) return
      if (!key) {
        setData(EMPTY)
        setUpdatedAt(null)
        setLoading(false)
        return
      }
      if (shared?.userKey === key) {
        setData(shared.data)
        setUpdatedAt(shared.at)
        setLoading(false)
        if (Date.now() - shared.at >= FRESH_MS) void loadShared(false)
        return
      }
      const snap = readSnapshot(key)
      if (!cancelled && snap && snap.mails.length > 0) {
        setData({
          ...EMPTY, connected: true,
          mails: snap.mails, applications: snap.applications || [], interviews: snap.interviews || [],
          steps: snap.steps || [], unfollowed: snap.unfollowed || [], drafts: snap.drafts || [],
          radar: snap.radar || [], issues: snap.issues || [],
          stale: true, snapshotAt: snap.savedAt,
        })
        setUpdatedAt(snap.savedAt)
        setLoading(false)
      }
      if (!cancelled) void loadShared(false)
    })()
    return () => { cancelled = true }
  }, [])

  // Manual refresh forces an incremental Gmail sync (only what's new — fast).
  const refresh = useCallback((force = true) => {
    setLoading(true)
    void loadShared(force).then(() => setLoading(false)).catch(() => setLoading(false))
  }, [])

  // Real-time pulse: quietly re-check every 2 minutes, and catch up when the tab comes back into focus, like the Gmail
  // app. However many pages are open, one check runs, since each asks only when the shared copy has aged.
  useEffect(() => {
    if (!data.connected) return
    const id = setInterval(() => {
      if (Date.now() - (shared?.at ?? 0) >= PULSE_MS - 5_000) void loadShared(false)
    }, PULSE_MS)
    const onFocus = () => { if (Date.now() - (shared?.at ?? 0) > 60_000) void loadShared(false) }
    const onVis = () => { if (!document.hidden) onFocus() }
    window.addEventListener("focus", onFocus)
    document.addEventListener("visibilitychange", onVis)
    return () => {
      clearInterval(id)
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("visibilitychange", onVis)
    }
  }, [data.connected])

  return { ...data, loading, refresh, updatedAt }
}

// ── Unfollowed domain helpers ───────────────────────────────────────────────

export function isUnfollowedDomain(domain: string, unfollowed: Array<{ domain: string }>): boolean {
  const d = domain.toLowerCase()
  return unfollowed.some(u => {
    const ud = u.domain.toLowerCase()
    return d === ud || d.endsWith("." + ud)
  })
}

export async function unfollowDomain(domain: string, companyName?: string): Promise<boolean> {
  try {
    const res = await fetch("/api/gmail/unfollowed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain, company_name: companyName }),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function refollowDomain(domain: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/gmail/unfollowed?domain=${encodeURIComponent(domain)}`, {
      method: "DELETE",
    })
    return res.ok
  } catch {
    return false
  }
}

// ── Account adapters ────────────────────────────────────────────────────────
// The _suite pages call acct(accountId) where accountId was "a1".."a4".
// Real Mail.account is the Gmail address. This adapter handles both.

export interface GmailAccount {
  id: string
  email: string
  label: string
  tint: string
  connected: boolean
}

const TINTS = ["#1c1b16", "#58564c", "#8d8975", "#bcb6a6", "#4d4b44"]

export function buildAccounts(emails: string[]): GmailAccount[] {
  const unique = [...new Set(emails)].slice(0, 4)
  return unique.map((email, i) => ({
    id: email,
    email,
    label: email.split("@")[0] || email,
    tint: TINTS[i % TINTS.length] as string,
    connected: true,
  }))
}

const FALLBACK_ACCOUNT: GmailAccount = {
  id: "unknown",
  email: "unknown",
  label: "Unknown",
  tint: "#8d8975",
  connected: false,
}

export function makeAcct(accounts: GmailAccount[]) {
  return (idOrEmail: string): GmailAccount =>
    accounts.find(a => a.id === idOrEmail || a.email === idOrEmail) || {
      ...FALLBACK_ACCOUNT,
      id: idOrEmail,
      email: idOrEmail.includes("@") ? idOrEmail : idOrEmail,
    }
}
