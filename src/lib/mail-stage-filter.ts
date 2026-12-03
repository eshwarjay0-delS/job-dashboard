// The stage filter for /api/gmail/threads (?stage=...).
//
// A mail row carries the stage its primary message's kind maps to
// (src/app/api/gmail/_lib.ts categoryToStage): "invite" | "rtr" | "rate" |
// "rejected" | "offer" | "followup" | "applied" | "pending". The endpoint
// used to ignore the stage parameter entirely and return the same
// unfiltered list, so the RTR and interview views could never narrow it.
// "interview" is accepted as the friendlier spelling of "invite".
export function normalizeStageParam(raw: string | null | undefined): string | null {
  const s = (raw || "").trim().toLowerCase()
  if (!s) return null
  if (s === "interview") return "invite"
  return s
}

export function filterMailsByStage<T extends { stage?: string | null }>(mails: T[], raw: string | null | undefined): T[] {
  const wanted = normalizeStageParam(raw)
  if (!wanted) return mails
  return mails.filter(m => (m.stage || "") === wanted)
}
