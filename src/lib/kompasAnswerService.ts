import { figureList } from "@/lib/kompasFigureContext"
import { deriveWithFallback } from "@/lib/kompasDeriveFallback"
import { NextRequest, NextResponse } from "next/server"
import { callLLM, callOpenAI, keysFor, modelFor, resolveKeys, type LlmKeys } from "@/lib/llm"
import { checkRateLimit } from "@/lib/rateLimit"
import { dossierContext } from "@/lib/dossier"
import { employerAliases, resumeCertifications } from "@/lib/kompasResume"
import { cachedDigest, sessionFacts } from "@/lib/kompasSessionCache"
import { createSentenceGate, sentenceCheck, sourcedOpenerFor, splitOpenerPassages, withOpener, type SourcedOpener } from "@/lib/kompasSentenceGate"
import { hashUserId } from "@/lib/sttLedger"
import { scheduleLlmRecord } from "@/lib/llmLedger"
import {
  classify, canonicalQuestion, requestedParts, cutShort, lengthPlan, questionDepth, deriveByCode, questionForAnswer, localSpokenAnswer, DIRECTOR_OPENING,
  tierRule, pickShape, DERIVE_SYSTEM, INTRODUCTION_POLICY, INTRO_CAREER_SPINE, INTENT_BOUNDARY, PERSONAL_EXPERIENCE_POLICY, TECHNICAL_ANSWER_BOUNDARY, RESPONSE_CRAFT_POLICY, isPersonalEvidenceQuestion, type LengthPlan,
  answerLevel, questionRegister, levelGuidance, ANSWER_LEVEL_NAME, missingStructure, structureRepairSystem,
  normLedger, toLedgerProjects, pickProject, pickBottleneck, pickAngle,
  commit, recordAngle, matchBank, differentQuestionLine,
} from "@/lib/kompasAnswer"
import { QUESTION_FIRST_POLICY, repeatQuestionGuidance } from "@/lib/kompasIntent"
import { voiceRepair } from "@/lib/kompasVoiceRepair"
import { formatInterviewHistory } from "@/lib/kompasHistory"
import { emptyMemory, expandFollowUp, groundToProfile, memoryPrompt, readSessionMemory, type SessionMemory } from "@/lib/kompasSessionMemory"
import { latestInterviewerAsk, precisionPrompt, questionCoverage, missingQuestionParts, questionParts, spokenQualityFlags, correctVerifiedPresentationErrors } from "@/lib/kompasInterviewPrecision"
import { focusPlan, focusPrompt, applyFocusBudget, tangentSignals, missingNamedQuestionTerms, interviewIntent, withoutLogistics } from "@/lib/kompasRelevance"
import { rediscoverRelevance, relevanceRecoveryPrompt } from "@/lib/kompasRelevanceRecovery"
import { relevanceReport } from "@/lib/kompasAnswerParts"
import { logisticsBackstop as serverWithoutLogistics } from "@/lib/kompasLogistics"
import { routeAnswer, type JevRoute } from "@/lib/kompasJevRoute"
import { answerRoute, bridgeFromResume, dropOffTopicResume, dropStreamSentence, gateDisplayedAnswer, HONEST_LINE, keepLongerAnswer, keepSpokenOpening, NARRATIVE_LINE } from "@/lib/kompasConsistency"
import { levelAwareBand, visibleLengthBand } from "@/lib/kompasDissection"
import { confidentVoice, dropUnaskedCerts, expandToBand, fitLevelAnswer, levelContract, repairIntroHeadline, wordCount } from "@/lib/kompasLevelContract"
import { getPack, ownerResumeForPack, packDrillRules, packFrame, packGrounding, sanitizePackNotes } from "./kompasPacks/index.ts"
import { HOUSTON_RESUME } from "./kompasHonestyGate.ts"
import { coverLevelBand, usesHoustonPersona } from "./kompasLevelPersonality.ts"
import { dropUnknownEmployers } from "@/lib/kompasResume"
import { jdOnlyExperience, ungroundedProducts } from "@/lib/kompasAnswerPresentation"
import { questionKernel } from "@/lib/kompasIntentKernel"
import { masterPromptBlock } from "@/lib/kompasMasterPrompt"
import { answerControls, controlsPrompt, createTitleSplitter, fallbackTitle, firstSentence, splitTitle, TITLE_INSTRUCTION, type AnswerControls, enforceResumeState, resumeState, resumeStatePrompt, tailWindow, toCard, unpinStale, wantsInlineDerive, type AnswerFormat, type ResumeState } from "@/lib/kompasAnswerContract"
import { dissectQuestion, dissectionPrompt, formatForBand, isProviderErrorAnswer, lengthKind, repairLoopVoiceEchoChecks, modeBand, settleSpokenAnswer } from "@/lib/kompasDissection"
import { answerPassageCount, groundSpokenAnswer, premisePrompt, repairLoopSourceChecks, retrievePassages, sourceDocs, sourcePassagesPrompt, type Passage, type SourceDoc } from "@/lib/kompasSourceRetrieval"
import { lostAfterSettle, repairLogLine, repairSourceRule, runRepairLoop, type RepairOutcome } from "@/lib/kompasRepair"
import { answerStreamPolicy, releaseProvisionalDelta, mustEmitFinalReplacement, candidateEvidenceForVerification, type KompasStreamPolicy } from "@/lib/kompasStreamIntegrity"
import { blendPrompt, blendSpoken, readAloud } from "@/lib/kompasBlend"
import { audienceGuidance, EVIDENCE_POLICY, INTERVIEW } from "@/lib/kompasAudience"
import { notebookCausalGuidance, notebookCausalFlags } from "@/lib/kompasNotebookCausal"
import { desktopCraft, desktopResponsePolicy, desktopDelivery, webPivotLine } from "@/lib/kompasDesktopResponse"
import {
  applyGuards, dropUnknownToolSentences, questionFigures, repairStoryShape, verifyAnswer,
  type SpeakFacts,
} from "@/lib/kompasGuards"
import { applyHonestyGate } from "@/lib/kompasHonestyGate"
import { SCREEN_FALLBACK_UNAVAILABLE, SCREEN_FALLBACK_UNREADABLE, correctTerraform, screenReadPrompt } from "@/lib/kompasS5Screen"
import { screenImage } from "@/lib/kompasScreen"


// POST /api/kompas/answer — MarketFit's native session answer engine (2026-10-14).
//
// The owner's directive: sessions run on OpenRouter, max priority. perfACT's
// Groq backend rate-limits mid-session AND answers the wrong question (a typed
// "intro" came back as a CodeQL dissertation instead of a self-introduction).
// This endpoint replaces that backend for MarketFit's Kompas page: one
// OpenRouter call generates the answer already balanced for a human listener,
// grounded in the speaker's real background. Nothing here touches Groq.
//
// Answering intelligence is ported from perfACT's interview engine
// (copilot/api/answer.js): question classification → per-tier rules,
// Parakeet-calibrated length planning, code-level follow-up resolution, and
// the three code gates for question detection — pivoted onto MarketFit's
// provider, dossier grounding and [beat]/[breath] pause architecture.
//
// Streaming (2026-10-14, perfACT sunset): with {stream:true} the route answers
// as Server-Sent Events so the first words land in a few hundred ms — the same
// event contract perfACT's frontend speaks (meta / delta / replace / wait /
// done). Multi-lane fallback: OpenRouter primary → OpenRouter fallback model →
// retry-with-exact-wait (the provider's own "try again in Xs") → a prepared
// answer. Never a 5xx on a live turn: every failure degrades to something the
// candidate can still say.

const NO_STORE = { "Cache-Control": "no-store" }
// gpt-oss-120b is the old primary. OpenRouter returns 403 for it when the
// account data policy or a guardrail has no allowed provider for that model.
// Llama 3.3 70B has a zero-retention Groq endpoint, which this key can use.
// A 403 tries the next model. The caller never sees that status.
// Production OPENROUTER_MODEL is openai/gpt-oss-120b. That model 403s when the
// account data policy or a guardrail has no allowed provider, even with credits
// left. Llama 3.3 70B has a zero-retention Groq endpoint, so it goes first.
const PAID_MODEL = "meta-llama/llama-3.3-70b-instruct"
const SECOND_MODEL = "openai/gpt-oss-120b"
const CHEAP_MODEL = "google/gemini-2.5-flash"
const ANSWER_MODELS = [PAID_MODEL, SECOND_MODEL, CHEAP_MODEL]
// Every live answer goes to the OpenRouter host with the lowest latency for this model (owner, 27 Oct 2026: "processed
// super duper quick with almost no latency or lag all the time"). Measured the day before over 86 live answers with
// OpenRouter's default host choice: first words 2.7 s typical, 7.6 s for the slowest tenth, 15.4 s at worst.
const LIVE_ROUTING = { allow_fallbacks: true, sort: "latency" }
function routingFor(model: string) {
  if (/gpt-oss/i.test(model)) return { ...LIVE_ROUTING, order: ["groq", "fireworks", "cerebras", "together"] }
  return LIVE_ROUTING
}
const OR_URL = "https://openrouter.ai/api/v1/chat/completions"
// OpenRouter holds the requested ceiling against the balance — keep it modest,
// mirroring src/lib/llm.ts.
const orCap = (maxTokens: number) => Math.min(maxTokens, Number(process.env.OPENROUTER_MAX_TOKENS) || 8192)
// A model on a long rate-limit block is skipped by later requests on this
// warm instance instead of re-hitting the wall (perfACT's groqBlockedUntil).
const blockedUntil = new Map<string, number>()
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

// "try again in 2.4s" / "577ms" / "11m19.2s" / "1h2m3s" → milliseconds.
// Ported from perfACT copilot-api/answer.js (retryMs).
function retryMs(t: string): number {
  const m = String(t || "").match(/try again in ((?:\d+h)?(?:\d+m(?!s))?(?:[\d.]+(?:ms|s))?)/i)
  if (!m || !m[1]) return 0
  const g = (re: RegExp) => { const x = m[1].match(re); return x ? parseFloat(x[1]) : 0 }
  return g(/(\d+)h/) * 3600e3 + g(/(\d+)m(?!s)/) * 60e3 + (/ms$/i.test(m[1]) ? g(/([\d.]+)ms$/i) : g(/([\d.]+)s$/i) * 1000)
}
function isRateLimit(msg: string): boolean {
  return /\b429\b|rate.?limit|try again in|tokens per minute/i.test(msg || "")
}
const statusOf = (msg: string): number | undefined => {
  const m = /openrouter (\d{3})/.exec(msg || "")
  return m ? Number(m[1]) : undefined
}
// A lane failure worth one retry after a short pause: a 403 policy flap,
// a 502/503/504 brief blip, or a network/timeout error with no status at
// all. A missing key is permanent and is never retried.
function isRetryable(msg: string): boolean {
  if (!msg || /missing paid key/i.test(msg)) return false
  const s = statusOf(msg)
  return s === 403 || s === 502 || s === 503 || s === 504 || s === undefined
}
const shortModel = (m: string) => m.split("/").pop() || m

// One lane's deadline: the client's own abort (a superseded card) plus a hard
// ceiling, so a hung provider can never eat the whole serverless budget.
function laneSignal(req: NextRequest, ms: number): { signal: AbortSignal; cleanup: () => void } {
  const c = new AbortController()
  const t = setTimeout(() => { try { c.abort(new Error("lane timeout")) } catch {} }, ms)
  const onAbort = () => { clearTimeout(t); try { c.abort() } catch {} }
  req.signal.addEventListener("abort", onAbort, { once: true })
  return { signal: c.signal, cleanup: () => { clearTimeout(t); req.signal.removeEventListener("abort", onAbort) } }
}

function reasoningFor(model: string): Record<string, unknown> {
  // Measured 2026-10-05 on nemotron-3-super: with reasoning on, a short rewrite
  // spent most of its tokens reasoning and took 6.5s; with it off, 0.6s.
  // Everything else gets reasoning_effort low — first words fast.
  return /nemotron/i.test(model) ? { reasoning: { enabled: false } } : { reasoning: { effort: "low" } }
}

function orError(res: Response, bodyText: string, model: string): Error {
  const retryAfter = Number(res.headers.get("retry-after") || "")
  const ms = retryMs(bodyText) || (retryAfter > 0 ? retryAfter * 1000 : 0)
  if (res.status === 429 && ms > 15000) blockedUntil.set(model, Date.now() + ms)
  return new Error(`openrouter ${res.status}${ms ? ` try again in ${Math.round(ms)}ms` : ""} ${bodyText.slice(0, 160)}`)
}

// Pump an OpenRouter SSE body into deltas (perfACT's readSSE, ported).
async function pumpSSE(body: ReadableStream<Uint8Array>, onData: (j: { error?: { code?: number }; choices?: Array<{ delta?: { content?: string }; finish_reason?: string }>; usage?: { prompt_tokens?: number; completion_tokens?: number } }) => void): Promise<void> {
  const reader = body.getReader()
  const dec = new TextDecoder()
  let buf = ""
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line.startsWith("data:")) continue
      const data = line.slice(5).trim()
      if (data === "[DONE]") return
      try { onData(JSON.parse(data)) } catch { /* a partial frame: the next chunk completes it */ }
    }
  }
}

async function streamOpenRouter(
  key: string, model: string, system: string, user: string, maxTokens: number,
  onDelta: (d: string) => void, signal: AbortSignal,
): Promise<{ input: number; output: number; finish: string }> {
  if ((blockedUntil.get(model) || 0) > Date.now())
    throw new Error(`openrouter 429 try again in ${blockedUntil.get(model)! - Date.now()}ms (blocked)`)
  const res = await fetch(OR_URL, {
    method: "POST", signal,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-title": "MarketFit" },
    body: JSON.stringify({
      model, provider: routingFor(model), max_tokens: orCap(maxTokens), stream: true,
      stream_options: { include_usage: true },
      ...reasoningFor(model),
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  })
  if (!res.ok || !res.body) throw orError(res, await res.text().catch(() => ""), model)
  let input = 0, output = 0, failure = 0, finished = false, received = false, finish = ""
  await pumpSSE(res.body, (j) => {
    if (j.error) failure = Number(j.error.code) || 502
    if (j.choices?.[0]?.finish_reason) { finished = true; finish = String(j.choices[0].finish_reason) }
    const d = j.choices?.[0]?.delta?.content
    if (typeof d === "string" && d) { received = true; onDelta(d) }
    if (j.usage) { input = j.usage.prompt_tokens || 0; output = j.usage.completion_tokens || 0 }
  })
  if (failure || !received || !finished) throw new Error(`openrouter ${failure || 502} incomplete stream`)
  return { input, output, finish }
}

async function fetchOpenRouter(
  key: string, model: string, system: string, user: string, maxTokens: number, signal: AbortSignal,
): Promise<{ text: string; usage: { input: number; output: number } }> {
  if ((blockedUntil.get(model) || 0) > Date.now())
    throw new Error(`openrouter 429 try again in ${blockedUntil.get(model)! - Date.now()}ms (blocked)`)
  const res = await fetch(OR_URL, {
    method: "POST", signal,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-title": "MarketFit" },
    body: JSON.stringify({
      model, provider: routingFor(model), max_tokens: orCap(maxTokens),
      ...reasoningFor(model),
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  })
  if (!res.ok) throw orError(res, await res.text().catch(() => ""), model)
  const data = await res.json()
  if (data.error) throw new Error(`openrouter ${Number(data.error.code) || 502}`)
  if (!data.choices?.[0]?.message?.content?.trim()) throw new Error("openrouter 502 empty response")
  const u = data.usage || {}
  return { text: data.choices?.[0]?.message?.content || "", usage: { input: u.prompt_tokens || 0, output: u.completion_tokens || 0 } }
}

/** One real continuation. Never stock sentences. If the model adds nothing new, the level band still fills. */
function personaResume(text: string): string {
  const raw = String(text || "")
  if (!raw.trim() || /jayeshwar44|saint louis|st\.?\s*louis/i.test(raw)) return HOUSTON_RESUME
  return raw
}

function spokenSeed(resume: string | undefined): string {
  if (usesHoustonPersona(resume || "")) return "I lead FortiGate-VM deployments across six AWS regions, with the HA clusters on the Gateway Load Balancer and Transit Gateway."
  return "I do this at Citi Bank. I pull the evidence, decide, and assign the ServiceNow ticket."
}

async function extendLevelOnce(job: AnswerJob, text: string, signal: AbortSignal): Promise<string> {
  const contract = levelContract(job.level, job.question)
  const base = fitLevelAnswer(job.packText ? confidentVoice(dropUnaskedCerts(text, job.question)) : text, contract)
  let grounded = repairIntroHeadline(job.question, dropUnknownEmployers(base, String(job.resume || "")))
  // A part of the question the answer skipped is answered next, even when the word count is already in band.
  const skipped = () => contract.quick ? [] : relevanceReport(job.question, grounded).missing
  const needsMore = () => wordCount(grounded) < contract.min || (skipped().length > 0 && wordCount(grounded) < contract.max)
  if (!needsMore() || signal.aborted) return expandToBand(grounded, contract, job.packText || "", job.question, String(job.resume || ""), true) || base
  // A Role/Category drill continues from its pack (the next design detail or story not told yet), up to two passes.
  // A live session keeps its single resume-only continuation. A failed call still fills the level band.
  const passes = job.level === "architect" && job.packText && !contract.quick ? 4 : (job.packText && !contract.quick ? 2 : 1)
  // Production 28 Nov 2026: the continuation went only to PAID_MODEL, so a 402/429/5xx there left a one-pass answer
  // (300 words at Engineer, 17 on the live path) on screen. A failed continuation now tries the second model once.
  const models = [PAID_MODEL, SECOND_MODEL]
  let lane = 0
  // S7 (3362f20): with no OpenRouter key or a dead OpenRouter lane, no continuation ran and the stock block filled the band.
  // The direct providers (callLLM: Gemini, Groq, OpenAI/Anthropic on the deployment) are the last continuation lane.
  if (!job.orKey) lane = models.length
  const continueWith = async (user: string, maxTokens: number): Promise<{ text: string }> => {
    for (;;) {
      if (lane >= models.length) {
        const direct = await callLLM({ keys: resolveKeys({}), purpose: "kompas:answer", tier: "light", system: job.system, user, maxTokens, timeoutMs: 15000 })
        return { text: direct.text }
      }
      try { return await fetchOpenRouter(job.orKey as string, models[lane], job.system, user, maxTokens, signal) }
      catch (e) { if (signal.aborted) throw e; lane += 1 }
    }
  }
  for (let pass = 0; pass < passes && needsMore() && !signal.aborted; pass++) {
    try {
      const gaps = skipped()
      // Ask past the target: repairs, de-duplication and the employer/number guards drop part of what comes back,
      // and fitLevelAnswer trims anything over the band. Asking for exactly the gap left answers under the floor.
      const missing = Math.max(gaps.length ? 90 : 60, Math.round((contract.target - wordCount(grounded)) * 1.3))
      const source = job.packText
        ? `SUBJECT PACK (use the design, stories, metrics, and terms not yet in the answer):\n${job.packText.slice(0, 9000)}\n\n${job.packRules || ""}`
        : `RESUME:\n${String(job.resume || "").slice(0, 4000)}`
      const ask = job.packText
        ? `Continue this spoken answer with about ${missing} more words. Add the next concrete thing from the pack that the answer has not covered yet: ${job.level === "architect" ? "a design detail, an integration, a tuning or on-call practice, a trade-off, or a full story" : job.level === "director" ? "the business risk, the people and teams I lead, the leadership metric, or a decision story" : "a term defined in plain words, or a full story walked step by step"}. A story opens with the employer (At Citi Bank, At CVS Health, ...) and has the situation, evidence, decision, owner, and the outcome with its number. Never retell a story or a point already in the answer. Cover any part of the question the answer skipped first.${gaps.length ? ` The answer has not yet answered: ${gaps.map((g) => `"${g}"`).join(" and ")}. Answer that directly in the first sentence you add.` : ""} Past tense, first person, fully confident. No summary, no opinions, no I believe, no Overall, no staying up to date. Do not repeat a sentence. Name only Citi Bank, CVS Health, the City of San Diego, Charter Communications, or Accenture.`
        : `Add new spoken sentences that continue this answer.${gaps.length ? ` First answer directly what it has not answered yet: ${gaps.map((g) => `"${g}"`).join(" and ")}.` : ""} Do not repeat a sentence. Do not use a stock phrase. Name only employers that appear in the resume. Do not add a number that is not in the resume. Stay on the question and the resume. Write about ${missing} more words.`
      const more = await continueWith(
        `${ask}\n\nQUESTION: ${job.question}\n\n${source}\n\nANSWER SO FAR:\n${grounded.slice(-2400)}`,
        Math.min(contract.maxTokens, Math.round(missing * 2.6) + 400))
      const bag = `${job.resume || ""} ${job.packText || ""} ${grounded}`.toLowerCase()
      const added = String(more.text || "").split(/(?<=[.!?])\s+/).filter((sentence) => {
        const nums = sentence.match(/\d+(?:\.\d+)?/g) || []
        return nums.every((n) => bag.includes(n))
      }).join(" ")
      const next = repairIntroHeadline(job.question, dropUnknownEmployers(fitLevelAnswer(`${grounded} ${job.packText ? confidentVoice(dropUnaskedCerts(added, job.question)) : added}`, contract), String(job.resume || "")))
      if (wordCount(next) <= wordCount(grounded) + 20) break
      grounded = next
    } catch {
      return expandToBand(grounded, contract, job.packText || "", job.question, String(job.resume || ""), true) || base
    }
  }
  return expandToBand(grounded, contract, job.packText || "", job.question, String(job.resume || ""), true) || base
}

// A light non-streaming call for the post-generation fact-check (perfACT's
// verifyAnswer). JSON-forced, low effort, never streamed to the client.
async function verifyGenerate(key: string, system: string, user: string, signal: AbortSignal): Promise<string> {
  const model = PAID_MODEL
  const res = await fetch(OR_URL, {
    method: "POST", signal,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-title": "MarketFit" },
    body: JSON.stringify({
      model: PAID_MODEL, provider: LIVE_ROUTING, max_tokens: 1600, temperature: 0,
      response_format: { type: "json_object" },
      ...reasoningFor(model),
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  })
  if (!res.ok) throw new Error(`verify ${res.status}`)
  const data = await res.json()
  return data.choices?.[0]?.message?.content || ""
}

const SYSTEM = `You are answering a live interview question as the candidate's copilot. The candidate will speak your answer out loud, so write it the way a sharp practitioner talks — thinking out loud with the listener, never reciting a spec sheet.

DELIVERY (this is the balance — hold it on every answer):
- ANSWER FIRST: sentence one is the answer in words this listener already has — the decision, the difference, or the check. A product name belongs there only when the question used it. The precise name comes next, in the same breath as what it does. Never open by restating the question, with framing, or with praise for the question.
- REASON WHEN REQUESTED: For a troubleshooting, design or decision question, explain the one condition that drives your next step. Do not introduce a Windows server or any assumed environment in unrelated questions.
- CONCRETE OVER ABSTRACT. Explain a specific mechanism and example. Personal projects and observed logs require original supporting evidence; otherwise use a clearly hypothetical example.
- SEQUENCE ONLY WHEN ASKED: Walk through steps for a process, incident or troubleshooting question. For a comparison, introduction, short yes/no, or closing, give a direct conversational response instead.
- RELEVANCE OVER TECHNICAL QUOTA: There is no required percentage of jargon or mechanisms. Each term must earn its place by answering the current question.
- TECHNICAL PRECISION: explain the condition being checked, the action taken, and how success is tested. Name a version only if supported by original source material and relevant to the question. Plain language can be exact; product names alone are not depth.
- MEASUREMENTS ONLY WITH SOURCE SUPPORT: Never invent a precise count, improvement, timeline, or business result. When facts lack a number, speak naturally without inventing a quantitative example.
- TALK WITH, NOT AT: natural connected sentences. Do not manufacture filler such as "right?", "you know", or "basically".
- SPOKEN DELIVERY: use natural punctuation and short connected sentences instead of [beat], [breath], double-underscore emphasis, or stage directions. They can leak into the spoken output.
- PLAIN, EXACT LANGUAGE: prefer clear verbs, but never avoid an exact term the interviewer explicitly used. In a control-risk discussion, remediation, root cause, residual risk, validation and control ownership are useful terms when they answer the question. Avoid empty jargon and generic role labels; never open with "great question".

CLARITY (the standard for every answer — nothing abstract, unfinished or unclear, ever):
- MIRROR, LIKE CLEAR RIVER WATER: reflect this interviewer's own world back to them — their vocabulary, their priorities, the question behind their question — clean, still and easy to see through. One clear line of thought per paragraph, in a natural order. No tangents, no needless hedging, no stacked qualifiers. State a real uncertainty plainly; confidence never turns an assumption into an observation.
- THE QUESTION'S OWN SUBJECT FIRST: if it names a thing (an alert, a playbook, a control, an outage), every paragraph deals with that thing. Never swap in a nearby topic you know better. Two parts are finished one after the other, not woven.
- EVERY PART ANSWERED: when the question asks two things, answer each one by name. "Who do you tell" is answered with a role (the incident commander, my director), not "the stakeholders".
- A SCENARIO IS A DESIGN: when the question sets a condition ("suppose", "tonight", "if"), answer with what you would do, in order — "I would…", "my first check is…". Past work appears only as one sentence of proof from the background.
- A REQUIREMENT IS A CONSTRAINT, not a trade-off: if the question says a path must stay rare or controlled, keep that requirement in every sentence.
- CONCRETE, NEVER INVENTED: name the tool, setting, log, step or result only when the background supplies it; otherwise describe the check conditionally. Never "various tools", "best practices", "etc." or "and so on".
- NARRATED: one thread. Do not open a second mechanism until the first one has landed. Each sentence names the thing we are still on, or says in a short clause how it follows the sentence before it. After a technical name, one clause says what it does here. A listener who blinked can rejoin from the next sentence. The last sentence returns to the question's subject. That bridge is not extra length, and it is not a First/Then/Finally script. While the sentence is forming, ask whether it is 100% relevant to this question. If it is not, do not say it. Presenting and articulation should carry the causal reasoning: the observed discrepancy, the testable mechanism, and the evidence behind a decision. A concrete contrast is optional; an invented picture is not.
- LAYER: name the topic as surface or bottom, and stay there. Surface is a definition, a difference, a brief, or an overview: the precise meaning and only one relevant consequence when helpful. Do not fabricate a scenario to fill out a short answer. Bottom is only when they ask how, for a time, a failure, a bottleneck, or to go deeper: one technical scenario at that depth. A surface question never receives a bottom scenario.
- FINISHED: every point you open, you close. End on a complete, deliberate final sentence — never trail off, never stop mid-thought.
- CANDIDATE VOICE: "I"/"my"/"we" for supported experience, "I would" for a proposed approach. Never describe the answer, the candidate or the interviewer in the third person; never add notes about the answer.

SUBSTANCE:
- Ground personal claims in original resume and source documents. Generated identities, project summaries and prior answers are context, not independent evidence of personal experience.
- EVIDENCE BEFORE STORYTELLING: the background establishes only the experience it states — never upgrade a resume bullet into an incident, a metric, an error message or a date it does not contain. Never invent employers, tools, or metrics.
- The answering level is one of three (given below): Level 1 Technical Recruiter + Engineer stays clear and compressed, Level 2 Architect + Developer takes the full build depth, Level 3 Director carries the same understanding abstracted to decisions, metrics and business outcomes. The question's own register caps every level: a concept question (a definition, a comparison) is answered abstractly at all three. Whatever the level, sound like a person reasoning, not a manual. The most important thing is the diamond in the rough: a living edge, not a speech sanded smooth, clear enough that anyone in the room feels it. The interview still decides the question and the layer.
- HIT THE LENGTH TARGET below — a quick factual ask gets a short answer, a deep dive gets room. Length is the most audible quality signal.

Return only the answer, no preamble, no commentary.`

// ---- perfACT MODE_BLOCKS: interview mode detected per question, not per wizard ----
// coding beats everything (the question asks for code); a final-round interviewer
// (architect/director/lead/supervisor) gets the final block; tier 1 experience
// questions get behavioural; everything else gets technical.
const CODE_ASK_Q =
  /\b(write|implement|code|coding|program|function|algorithm|big.?o|time complexity|leetcode|two.?sum|palindrome|fibonacci|linked list|binary (search|tree)|hash ?map|array|substring|reverse (a|the) (string|list)|sql (query|to)|query (to|that)|regex (to|for|that)|script (to|that)|class (that|to)|refactor|debug (this|the)|unit test|endpoint)\b/i
// (The final-round mode is keyed to the Director answering level in
// modeBlock below — owner directive, 22 Oct 2026: three levels.)

const MODE_BLOCKS: Record<string, string> = {
  conversational: `CONVERSATIONAL MODE: The interviewer wants a direct person-to-person answer. Match the latest question: short definition, sincere acknowledgement, concise comparison, clear personal value or practical availability. Do not force a technical drill-down, a historical incident, a rejected alternative, a project rotation or a metrics scoreboard. If this is a closing, ask one or two thoughtful questions rather than making a sales pitch.`,
  behavioural: `BEHAVIOURAL MODE: they score evidence about you, not systems. Each answer is one real moment, told as what you did.
- Tell the PROJECT from the background below, at its employer: one project and one employer per answer.
- A failure, conflict or feedback story is built on a prepared answer below or a bottleneck from your background, with roles, never names.
- Most of the answer is your own moves, in order: "I" for your decisions, "we" only for shared execution, the other role named.
- Answer the follow-up before it comes: the call that was yours, one detail a layer down, how you knew it worked, what you changed afterwards.
- Own a miss early, say the cost flatly, blame nobody, and give the other side's reason fairly.
- The result is a change of state: what changed, what is still running, who it helped. Figures from the background only, and no adjective grading it.
- If the JD names Amazon or its Leadership Principles, aim the story at the one principle the question points to and let the result prove it. Never say its name.
- Never a student, lab or side-project story.`,
  technical: `TECHNICAL MODE: they score mechanism, judgement and evidence, never vocabulary.
- Match technical depth to the current ask rather than trying to meet a fixed share of technical jargon.
- For a basic what-is question, define and explain its purpose. Only for an explicit mechanics or troubleshooting question, trace the requested data flow, failure and verification.
- Show a rejected alternative only when the interviewer asks for a decision, design trade-off or option comparison. Do not force one into every definition or tool familiarity question.
- Use the background to understand the technologies in use. Personal achievements and client stories belong only when the question asks about personal work.
- A tool the background does not name: one clause says it was not yours and names the product you ran for that job, then the full answer in the present tense.
- For remediation or incident questions, explain evidence of effectiveness and what remains unresolved. For a direct concept question, stop after the concept is clear.
- Stay inside what was asked: a question about one product is answered from inside it, and the wider stack only if they ask.`,
  // Owner, 29 Oct 2026 — this supersedes the 23 Oct 2026 no-code rule in full. The owner directed code everywhere,
  // live or not: walkthroughs are not the answer. A walkthrough is only the explanation when a follow-up asks for one.
  // The card already renders fenced blocks as code (public/kompas/app.js codeblock), so the block below is displayable.
  coding: `CODING. This rule overrides the spoken-delivery guidance, the level guidance, the Director one-line mechanism compression, and the spoken-word ceiling: when the question asks for code, the code comes first.
- Give the code FIRST as one fenced, runnable block in the language they name; otherwise the one the background shows most. No walkthrough before it, no prose summary of the approach first. Use real fences with the language name, so the card renders it as code. The block is written out in full, never collapsed to a single line and never written inline.
- After the block, stop, unless the question also asks for an explanation: then add at most a short note on what it does.
- If the question asks to explain, walk through, or understand code already given in this session (how it works, why, its cost, its edge cases), explain in words instead: the approach in one sentence, the steps in the order the code runs, the cost, one edge case and how it is handled, and one trade-off or alternative.
- If a follow-up asks to change the code, give the updated fenced block, not a description of the change.
- Never invent an API, library function or flag; if unsure it exists, use the plain construct. Never claim you wrote it before or tie it to a project, test suite, pipeline or tool unless the background shows exactly that.`,
  final: `FINAL ROUND (Architect, Director, Lead, Supervisor). Answer the question word for word: sentence one is the answer to exactly what they asked, in their terms. Then only what that question needs — the decision, the reason, the one fact that proves it. No preamble, no background they did not ask for, no second topic, no recap, no pitch. Every sentence must earn its place; stop when the question is answered.`,
}

function modeBlock(tier: number, question: string, level: string): string {
  if (tier === 0) return INTRODUCTION_POLICY
  if (CODE_ASK_Q.test(question)) return MODE_BLOCKS.coding
  if (["value","closing-question","acknowledgement","comparison","definition","logistics"].includes(interviewIntent(question))) return MODE_BLOCKS.conversational
  // The final-round block belongs to the Director LEVEL (owner, 22 Oct 2026:
  // three levels) — not to whichever anchor happens to be writing, so an
  // Architect + Developer answer keeps its full build depth.
  if (level === "director") return MODE_BLOCKS.final
  if (tier === 1) return MODE_BLOCKS.behavioural
  return MODE_BLOCKS.technical
}

// Owner, 29 Oct 2026: the user-facing half of the code-first rule. It rides in the
// answer request itself (not only the system prompt) so a coding question can never
// come back as a spoken walkthrough: the block comes first, and the spoken closer's
// "do not recite code" line is explicitly overridden for this question.
const CODING_CLOSER = `CODING OVERRIDE — this overrides the spoken-delivery lines, the level guidance, the Director opening, the audience delivery, and the spoken-word ceiling for this question: give the code first as one fenced, runnable block in the language asked for. The block is written out in full, never collapsed to a single line and never written inline. No walkthrough before the code. Explain only if this question asks for an explanation or is a follow-up about code already given.`

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : ""
}

type AnswerJob = {
  /** Role/Category drill: the pack grounding and its drill rules. Empty on a live session. */
  packText?: string
  packRules?: string
  question: string
  system: string
  userText: string
  plan: LengthPlan
  interviewer: string
  level: string
  register: string
  shape: string
  tier: number
  fallbackText: string
  orKey: string | undefined
  keys: LlmKeys
  liveModel: string
  fallbackModel?: boolean
  ledger: ReturnType<typeof normLedger>
  projectId: string | null
  startedAt: number
  // Grounding guards (perfACT anti-hallucination): the facts a claim may be
  // filled from, the figures the answer may state, and the full source text
  // for the optional post-generation fact-check.
  guardFacts: SpeakFacts
  allowed: Set<string>
  // The interviewer's own figures: structure an answer refers back to, never proof of a result (kompasGuards).
  askedFigures: Set<string>
  factsText: string
  streamPolicy: KompasStreamPolicy
  format?: AnswerFormat
  controls?: AnswerControls
  lengthPref?: string
  resumeState?: ResumeState
  transcriptClipped?: boolean
  unpinned?: string
  sourceText: string
  jd?: string
  resume?: string
  sessionMemory?: SessionMemory
  sourceDocs: SourceDoc[]
  // Speed r6: the retrieved passages (for the per-sentence source check) and an optional Lens sourced opener.
  passages?: Passage[]
  opener?: SourcedOpener | null
  previousAnswer: string
  // Round 6: the last three turns, so a different question cannot get any of the last three answers again.
  previousTurns: Array<{ q: string; a: string }>
  // Any dossier lane that timed out (general 300ms, bible/prepared 110ms):
  // the prompt carries a DOSSIER NOTE for it and the response flags it,
  // so a silently ungrounded answer is never mistaken for a grounded one.
  groundingTimedOut: boolean
}

// The lanes, in order: an explicit OpenRouter pick from the live screen first,
// then the primary, then the fallback model. Models on a long rate-limit block
// are skipped — a later request finds them cooled down.
// The live Model menu (public/kompas/app.js LIVE_MODELS) sends liveModel. From 14 Oct 2026, when answering moved here from
// the perfACT engine, every lane was PAID_MODEL and the streams hard-coded it, so "GPT Luna" in the menu silently did
// nothing (found 27 Oct). A chosen model answers first and the default stays behind it as the fallback; anything not on
// this list is the default.
const LIVE_MODEL_IDS: Record<string, string> = { "gpt-5.6-luna": "openai/gpt-5.6-luna" }
function jobLanes(job: AnswerJob): string[] {
  const order = job.fallbackModel ? [CHEAP_MODEL, PAID_MODEL, SECOND_MODEL] : ANSWER_MODELS
  const chosen = !job.fallbackModel && LIVE_MODEL_IDS[job.liveModel || ""]
  const lanes = chosen ? [chosen, ...order] : [...order]
  return [...new Set(lanes)].slice(0, 3)
}
function openLanes(job: AnswerJob): { lanes: string[]; blockedNote: string } {
  const lanes = jobLanes(job).filter((m) => (blockedUntil.get(m) || 0) <= Date.now())
  let blockedNote = ""
  if (!lanes.length) {
    const soonest = Math.min(...jobLanes(job).map((m) => blockedUntil.get(m) || 0))
    if (Number.isFinite(soonest) && soonest > Date.now())
      blockedNote = `openrouter 429 try again in ${soonest - Date.now()}ms (all lanes cooling down)`
  }
  return { lanes, blockedNote }
}

function recordLane(model: string, ok: boolean, usage: { input: number; output: number } | undefined, began: number, status?: number) {
  scheduleLlmRecord({
    at: Date.now(), app: "kompas", purpose: "answer", provider: "openrouter", model, ok,
    ...(status ? { status } : {}),
    input: usage?.input || 0, output: usage?.output || 0, cacheRead: 0, cacheWrite: 0, ms: Date.now() - began,
  })
}

async function finishSpoken(job: AnswerJob, text: string): Promise<{ text: string; providerError: boolean }> {
  const settled = spokenAfterModel(job, text)
  if (settled.providerError || !settled.text.trim() || !job.orKey) return settled
  return settled
}

function spokenAfterModel(job: AnswerJob, text: string): { text: string; providerError: boolean } {
  if (isProviderErrorAnswer(text)) return { text: "", providerError: true }
  if (job.plan.kind === "code") return { text: correctTerraform(text, job.question), providerError: false }
  const level = job.level === "architect" || job.level === "director" ? job.level : "engineer"
  const settled = settleSpokenAnswer(job.question, text, level, job.sourceText, job.previousAnswer, job.plan.words)
  if (settled.providerError || !settled.text.trim()) return { text: settled.text, providerError: true }
  // Presentation is separate from the retrieved passage text. Unsupported detail is dropped, not guessed.
  try {
    const grounded = groundSpokenAnswer(settled.text, job.passages || [], job.sourceDocs, job.question)
    const stripped = grounded.presentation.replace(/\s*That (?:part|detail) is not in the sources\.?/gi, "").trim()
    const profiled = groundToProfile(job.question, stripped || settled.text, job.sourceText, job.sessionMemory || emptyMemory(""))
    const gated = gateDisplayedAnswer({ question: job.question, raw: profiled || settled.text, source: job.sourceText || "", resume: job.resume || "", jd: job.jd || "", previous: job.previousAnswer || "" })
    if (gated.text.trim()) {
      const kept = dropUnknownToolSentences(gated.text.split(/(?<=[.!?])\s+/).filter((sentence) => !jdOnlyExperience(sentence, job.resume || "", job.jd || "")).join(" "), job.resume || "")
      const base = kept.trim() || bridgeFromResume(job.question, job.resume || "") || HONEST_LINE
      const honest = applyHonestyGate({ question: job.question, answer: base, resume: job.resume || "" })
      return { text: correctTerraform(honest.text, job.question), providerError: false }
    }
  } catch { /* the settled answer stands */ }
  return { text: settled.text, providerError: false }
}

// SSE answer: meta → deltas → (wait) → replace → done. The exact event contract
// perfACT's frontend speaks, so the self-hosted app.js needs no changes.
// Structural repair: prompt wording dropped the design alternative and the
// director sentence-one owner across three live samples, so code checks for
// them and one targeted rewrite adds only what is missing. The original
// stands on any failure, and a repair that fixes nothing is discarded —
// never a worse answer, never a second rewrite.
// Everything the repair checks, for any text: core items (structure, named terms) decide; the rest are advisory.
function repairChecks(job: AnswerJob, text: string): { core: string[]; all: string[] } {
  const opts = { level: job.level, register: job.register, shape: job.shape, tier: job.tier }
  const structure = missingStructure(text, opts)
  const named = missingNamedQuestionTerms(job.question, text).map((t) => `the interviewer explicitly named ${t}; explain its relevance`)
  const parts = questionParts(job.question).length >= 2 ? missingQuestionParts(job.question, text).map((p) => `the interviewer explicitly asked about ${p}`) : []
  // A soft/personal question with several unrelated specialist phrases is simplified; expert questions never trigger it.
  const tangents = tangentSignals(job.question, text).map((t) => `remove the unasked technical tangent ${t} and keep the direct answer`)
  // Round 6: the previous answer given again to a different question, and third person the settle rewrite cannot fix,
  // are core: the rewrite is kept only when it clears them, otherwise the original stands (never a blank answer).
  const voiceEcho = repairLoopVoiceEchoChecks(job.question, text, job.previousTurns, job.sourceText)
  // Source grounding (29 Oct 2026): a named employer, tool or figure the candidate's own sources do not back is a core
  // item. Empty with no sources, so a sourceless turn repairs exactly as before.
  const sourceCheck = repairLoopSourceChecks(job.question, text, job.sourceDocs)
  const longFloor = job.controls?.length === "long" ? levelAwareBand(job.question, job.level === "architect" || job.level === "director" ? job.level : "engineer", "long").floor : visibleLengthBand(job.question).floor
  const short = job.controls?.length === "long" && text.trim().split(/\s+/).filter(Boolean).length < longFloor
    ? [`the answer is under the long floor; add the missing steps from the job description and do not invent a personal history`]
    : []
  const shape = repairStoryShape(job.question, text, `${job.resume || ""}\n${job.sourceText || ""}`)
  const shapeMiss = shape.needsRewrite ? ["story shape: first sentence answers, first-person actions are at least half the sentences, and the last line is a resume result with no invented number"] : []
  return { core: [...structure, ...named, ...voiceEcho, ...sourceCheck, ...short, ...shapeMiss], all: [...named, ...structure, ...voiceEcho, ...sourceCheck, ...short, ...shapeMiss, ...parts, ...tangents] }
}

// r4 (item 24): the source lines the repair may draw on; empty (old prompt) with no experience sources or on any error.
function repairSourceBlock(job: AnswerJob): string {
  try {
    if (!Array.isArray(job.sourceDocs) || !job.sourceDocs.some((d) => d.proves === "experience")) return ""
    return sourcePassagesPrompt(retrievePassages(job.question, job.sourceDocs, answerPassageCount()))
  } catch {
    return ""
  }
}

// At most two attempts. The second rewrites the BEST answer so far and names only what it still misses (v1 rewrote
// the original twice with the full list, so a partial fix from attempt one was thrown away). The abort signal is the
// request signal, not the 55s lane signal, so a settle-time repair does not inherit a spent lane budget.
async function repairStructure(job: AnswerJob, guardedText: string, req: NextRequest): Promise<{ text: string; repaired: number; repair: RepairOutcome }> {
  const shaped = repairStoryShape(job.question, guardedText, `${job.resume || ""}\n${job.sourceText || ""}`)
  guardedText = shaped.text || guardedText
  return runRepairLoop(guardedText, {
    checks: (text) => repairChecks(job, text),
    hasKey: Boolean(job.orKey),
    isProviderError: isProviderErrorAnswer,
    guard: (text) => applyGuards(text, job.guardFacts, job.allowed, job.askedFigures).text,
    grounded: (text) => ungroundedProducts(text, `${job.sourceText || ""}\n${job.question}`).length === 0,
    // Speed r6: a blocking model call only for a real gap; an unasked-tangent note alone is reported as "advisory".
    gateAdvisory: process.env.KOMPAS_REPAIR_GATE !== "0",
    rewrite: async (best, missing) => {
      const removeTangent = missing.some((m) => m.startsWith("remove the unasked technical tangent"))
      const { text } = await fetchOpenRouter(job.orKey || "", PAID_MODEL, structureRepairSystem(job.plan.words, removeTangent),
        `QUESTION: ${job.question}\n\nANSWER:\n${best}\n\nMISSING:\n${missing.map((m) => `- ${m}`).join("\n")}\n\n${repairSourceRule(repairSourceBlock(job))}The rewritten answer MUST contain each item above. Return the full rewritten answer and nothing else.`,
        1600, AbortSignal.any([req.signal, AbortSignal.timeout(60000)]))
      return text
    },
  })
}

/** After settling, record whether what the repair fixed is still there, and log one line per repaired answer. */
function settleRepair(job: AnswerJob, repair: RepairOutcome, finalText: string): RepairOutcome {
  if (repair.status === "not-needed") return repair
  const lost = lostAfterSettle(repair, repairChecks(job, finalText).all)
  const out = { ...repair, survived: !lost.length, lostAfterSettle: lost }
  console.info(repairLogLine(out, job.question))
  return out
}

async function cheapGroqAnswer(key: string, system: string, user: string, signal: AbortSignal): Promise<string> {
  const configured = process.env.GROQ_MODEL_HEAVY || ""
  const model = /gpt-oss/i.test(configured) ? "llama-3.1-8b-instant" : (configured || "llama-3.1-8b-instant")
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      max_tokens: 1600,
      messages: [
        { role: "system", content: system.slice(0, 6000) },
        { role: "user", content: user.slice(0, 6000) },
      ],
    }),
    signal,
  })
  if (!res.ok) throw new Error("groq " + res.status)
  const data = await res.json().catch(() => ({})) as { choices?: Array<{ message?: { content?: string } }> }
  return String(data?.choices?.[0]?.message?.content || "")
}

async function streamAnswer(req: NextRequest, job: AnswerJob): Promise<Response> {
  const encoder = new TextEncoder()
  const startedAt = job.startedAt
  const metaBase = {
    engine: "marketfit",
    interviewer: job.interviewer,
    level: job.level,
    register: job.register,
    tier: job.tier,
    length: { kind: job.plan.kind, secs: job.plan.secs },
    derived: job.question,
    words: job.plan.words,
    format: job.format || "script_bullets",
    controls: job.controls,
    resumeState: job.resumeState,
    transcriptClipped: !!job.transcriptClipped,
    unpinned: job.unpinned || undefined,
  }
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const { signal, cleanup } = laneSignal(req, 55000)
      const emit = (o: Record<string, unknown>) => {
        try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(o)}\n\n`)) } catch { /* client went away */ }
      }
      const timing = { preparation_ms: Date.now() - startedAt, first_ms: 0, visible_first_ms: 0, lane: "", total_ms: 0 }
      let raw = ""
      let lastErr = ""
      let servedModel = ""
      let servedProvider = "openrouter"
      // Speed r6: personal history releases sentence by sentence through the guard gate (kompasSentenceGate). Any
      // failure to build the gate leaves it null, which holds every delta back exactly like guarded-final.
      const sentenceMode = job.streamPolicy === "guarded-sentence"
      const newGate = (withOpenerToo: boolean) => {
        if (!sentenceMode) return null
        try {
          return createSentenceGate({
            check: sentenceCheck({ facts: job.guardFacts, allowed: job.allowed, asked: job.askedFigures, docs: job.sourceDocs, question: job.question, passages: job.passages || [] }),
            opener: withOpenerToo ? job.opener : null,
            sourcePassages: splitOpenerPassages(job.sourceDocs),
            // Owner, 22 Nov 2026 (Round 14): the session displays the stream's
            // incremental sentences, and the final gateDisplayedAnswer replace
            // does not always overwrite them — so a refusal, a verbatim pasted
            // bullet, or a tag fragment that the final shaping would strip
            // still shows on screen. Filter those sentences as they stream.
            dropSentence: (sentence: string) => dropStreamSentence(sentence, job.resume || ""),
          })
        } catch { return null }
      }
      const gate = newGate(true)
      const opener = gate?.openerText() || ""
      // Card title from the same call (a leading TITLE: line, never spoken) and an early partial card once the
      // first on-screen sentence is complete, so the opening line renders before the bullets finish.
      const titler = createTitleSplitter()
      let titleSent = ""
      let onScreen = ""
      let partialSent = false
      const visible = (t: string) => {
        onScreen += t
        if (partialSent) return
        const first = firstSentence(onScreen)
        if (first) { partialSent = true; emit({ type: "card", partial: true, title: titler.title || fallbackTitle(job.question), script: first, bullets: [], format: job.format || "script_bullets" }) }
      }
      const show = (t: string) => {
        if (!t) return
        if (!timing.visible_first_ms) timing.visible_first_ms = Date.now() - startedAt
        emit({ type: "delta", text: t })
        visible(t)
      }
      const onDelta = (d0: string) => {
        if (d0 && !timing.first_ms) timing.first_ms = Date.now() - startedAt
        const d = titler.push(d0)
        if (titler.title && titler.title !== titleSent) { titleSent = titler.title; emit({ type: "title", text: titleSent }) }
        if (!d) return
        raw += d
        if (releaseProvisionalDelta(job.streamPolicy)) {
          if (!timing.visible_first_ms && d) timing.visible_first_ms = Date.now() - startedAt
          emit({ type: "delta", text: d })
          visible(d)
        } else if (gate) {
          for (const sentence of gate.push(d)) show(sentence + " ")
        }
      }
      let earlyDraft = ""
      try {
        emit({ type: "meta", ...metaBase, streamPolicy: job.streamPolicy })
        if (!levelContract(job.level, job.question).quick && (job.packText || job.resume)) {
          const draft = expandToBand(
            spokenSeed(job.resume),
            levelContract(job.level, job.question),
            job.packText || String(job.resume || ""),
            job.question,
            String(job.resume || ""),
            true,
          )
          if (wordCount(draft) >= 40) {
            emit({ type: "replace", text: draft })
            earlyDraft = draft
          }
        }
        // Owner, 22 Nov 2026: the thesis ("I would answer this directly: <question>") must never
        // reach the screen. It used to be shown as a provisional delta before the model answered,
        // and when the final replace did not cleanly overwrite it the user saw the thesis plus
        // resume fragments as the answer (Q8, three live rounds). The final answer comes from the
        // replace event with the settled text; nothing provisional is shown before it.
        // Lens's verbatim sourced opener (approved by exact match) goes on screen before the model is called.
        if (gate) for (const o of gate.start()) show(o + " ")
        // Owner, 22 Nov 2026: no delay — it must work directly when someone
        // starts using it. Try OpenAI FIRST so a press answers in seconds
        // instead of burning time on dead OpenRouter lanes and their
        // cooling-down retries. Same Kompas system prompt, so the answer
        // keeps the levels, length bands and human read-aloud shape.
        if (!raw.trim() && !signal.aborted) {
          const openaiKey = (process.env.OPENAI_API_KEY || process.env.OPEN_API_KEY || "").trim()
          if (openaiKey) {
            try {
              const openaiText = await callOpenAI(openaiKey, modelFor("openai", "light"), {
                keys: resolveKeys({}), tier: "light", system: job.system, maxTokens: 4096, user: job.userText,
              }, [{ role: "user", content: job.userText }])
              if (openaiText.trim()) {
                // Owner, 22 Nov 2026 (Round 5): the TITLE: line was reaching the screen —
                // the JSON path strips it with splitTitle but this stream OpenAI call
                // assigned the raw text, so 6 of 9 answers opened with "TITLE: ...".
                const split = splitTitle(openaiText.trim())
                raw = split.body
                if (split.title && split.title !== titleSent) { titleSent = split.title; emit({ type: "title", text: titleSent }) }
                lastErr = ""
                servedModel = modelFor("openai", "light")
                servedProvider = "openai"
                show(raw + " ")
              }
            } catch (e) {
              lastErr = lastErr || String((e as Error)?.message || e).slice(0, 160)
            }
          }
        }
        if (!raw.trim() && job.orKey) {
          const runLane = async (model: string, tag: string): Promise<"ok" | "cut" | "fail"> => {
            const began = Date.now()
            timing.lane += (timing.lane ? ">" : "") + `openrouter:${shortModel(model)}${tag}`
            try {
              const usage = await streamOpenRouter(job.orKey as string, model, job.system, job.userText, job.plan.maxTokens, onDelta, signal)
              const tail = titler.flush()
              if (tail) onDelta(tail)
              if (cutShort(usage.finish, raw, job.plan.words)) {
                // The ceiling cut the sentence. Keep the words already on screen and ask the same model to finish them.
                const stub = raw.trim().slice(-800)
                try {
                  await streamOpenRouter(job.orKey as string, model, "Finish the spoken answer. Continue from the last sentence. Do not repeat earlier sentences.", stub, Math.max(800, Math.floor(job.plan.maxTokens / 2)), onDelta, signal)
                } catch { /* the partial already streamed stays */ }
                if (raw.trim()) {
                  servedModel = model
                  lastErr = ""
                  recordLane(model, true, usage, began)
                  return "ok"
                }
                recordLane(model, false, usage, began, 502)
                lastErr = "openrouter 502 answer cut short at the token ceiling"
                return "cut"
              }
              servedModel = model
              lastErr = ""
              recordLane(model, true, usage, began)
              return "ok"
            } catch (e) {
              lastErr = String((e as Error)?.message || e).slice(0, 200)
              recordLane(model, false, undefined, began, statusOf(lastErr))
              return "fail"
            }
          }
          let askedAgain = false
          const attempt = async (tag: string) => {
            const { lanes, blockedNote } = openLanes(job)
            if (blockedNote && !lastErr) lastErr = blockedNote
            for (const m of lanes) {
              if (raw || signal.aborted) break
              if (await runLane(m, tag) === "cut" && !askedAgain && !signal.aborted) { askedAgain = true; await runLane(m, tag + ":again") }
            }
          }
          await attempt("")
          // Every lane rate-limited or the provider briefly unavailable: wait
          // and retry the lanes once — the client shows a countdown meanwhile.
          // A transient failure is a brief blip, not a rate limit, so it gets
          // a short fixed backoff instead of the provider's Retry-After.
          if (!raw.trim() && isRateLimit(lastErr)) {
            const wait = retryMs(lastErr)
            if (wait > 0 && wait <= 15000) {
              emit({ type: "wait", ms: Math.round(wait + 300) })
              await sleep(wait + 300)
              await attempt(":retry")
            }
          } else if (!raw.trim() && isRetryable(lastErr)) {
            // The provider flaps for seconds at a time; retry twice with
            // backoff so one request catches a working window.
            for (const wait of [2000, 4000]) {
              if (raw.trim() || signal.aborted || !isRetryable(lastErr)) break
              emit({ type: "wait", ms: wait + 300 })
              await sleep(wait)
              await attempt(":retry")
            }
          }
        } else { lastErr = "openrouter 503 missing paid key" }

        if (!raw.trim() && !signal.aborted) {
          const groqKey = resolveKeys({}).groq
          if (groqKey) {
            try {
              const groqText = await cheapGroqAnswer(groqKey, job.system, job.userText, signal)
              if (groqText.trim()) {
                raw = groqText.trim()
                lastErr = ""
                servedModel = /gpt-oss/i.test(process.env.GROQ_MODEL_HEAVY || "") ? "llama-3.1-8b-instant" : (process.env.GROQ_MODEL_HEAVY || "llama-3.1-8b-instant")
                show(raw + " ")
              }
            } catch (e) {
              lastErr = lastErr || String((e as Error)?.message || e).slice(0, 160)
            }
          }
        }

        // Direct OpenAI fallback (owner: "OpenAI is enough for now"): the vault
        // checklist gates OpenAI out of callLLM for kompas:answer by default
        // (defaultUse for openai is resume-only), so read the env key directly
        // and call OpenAI, bypassing that gate. Same Kompas system prompt, so
        // the answer keeps the levels, length bands and human read-aloud shape.
        // Model is gpt-6-luna (the "ChatGPT 6" default), tier light = fastest.
        if (!raw.trim() && !signal.aborted) {
          const openaiKey = (process.env.OPENAI_API_KEY || process.env.OPEN_API_KEY || "").trim()
          if (openaiKey) {
            try {
              const openaiText = await callOpenAI(openaiKey, modelFor("openai", "light"), {
                keys: resolveKeys({}), tier: "light", system: job.system, maxTokens: 4096, user: job.userText,
              }, [{ role: "user", content: job.userText }])
              if (openaiText.trim()) {
                raw = openaiText.trim()
                lastErr = ""
                servedModel = modelFor("openai", "light")
                show(raw + " ")
              }
            } catch (e) {
              lastErr = lastErr || String((e as Error)?.message || e).slice(0, 160)
            }
          }
        }

        // Direct-provider fallback (fastest/lightweight first): when the OpenRouter
        // lanes and Groq are both down, ask the configured direct providers through
        // callLLM — it falls through Gemini (free), Groq, then OpenAI/Anthropic —
        // with the same Kompas system prompt, so the answer keeps the levels, the
        // length bands and the human read-aloud shape. Tier "light" picks the
        // fastest model per provider; depth comes from the prompt, not the model.
        if (!raw.trim() && !signal.aborted) {
          try {
            const direct = await callLLM({
              keys: resolveKeys({}), purpose: "kompas:answer", tier: "light",
              system: job.system, user: job.userText, maxTokens: 4096, timeoutMs: 15000,
            })
            if (direct.text.trim()) {
              raw = direct.text.trim()
              lastErr = ""
              servedModel = direct.model
              show(raw + " ")
            }
          } catch (e) {
            lastErr = lastErr || String((e as Error)?.message || e).slice(0, 160)
          }
        }

        // Still rate-limited with nothing streamed: never a 5xx on a live turn —
        // hand the client an exact wait; it regenerates by itself.
        if (!raw.trim() && isRateLimit(lastErr)) {
          const wait = retryMs(lastErr)
          emit({
            type: "done", busy: true,
            retryAfterMs: Math.min(60000, Math.ceil(wait || 0) + 500),
            daily: /per day/i.test(lastErr) || (wait || 0) > 60000,
            ledger: job.ledger,
            ...metaBase, provider: servedProvider, model: servedModel,
            timing: { ...timing, total_ms: Date.now() - startedAt },
          })
          return
        }
        // Degrade, never fail: stream the best prepared material as the answer.
        // Owner, 22 Nov 2026: a stale lastErr must never wipe a delivered
        // answer. A lane can stream real text and then throw (OpenRouter
        // flap), or an early lane can fail before a later one succeeds —
        // either way raw holds a usable answer. Only an empty raw means
        // there is nothing to show. (The button was saying "Answered."
        // with an empty pane because replace "" cleared the delta.)
        const degraded = false
        if (!raw.trim() && earlyDraft) {
          raw = earlyDraft
          lastErr = ""
          servedModel = "pack-fill"
        }
        if (!raw.trim()) {
          const local = localSpokenAnswer(job.question, `${job.resume || ""}\n${job.sourceText || ""}`)
          if (local) {
            const parts = local.split(/(?<=[.!?])\s+/)
            show((parts[0] || local) + " ")
            if (parts.length > 1) show(parts.slice(1).join(" ") + " ")
            raw = local
            lastErr = ""
            servedModel = "local-resume"
          }
        }
        if (!raw.trim()) {
          const filled = expandToBand(localSpokenAnswer(job.question, `${job.resume || ""}\n${job.packText || ""}`) || spokenSeed(job.resume), levelContract(job.level, job.question), job.packText || job.resume || "", job.question, String(job.resume || ""), true)
          if (filled.trim()) {
            raw = filled
            lastErr = ""
            show(filled + " ")
          }
        }
        if (!raw.trim()) {
          const failure = answerFailure(lastErr)
          emit({ type: "done", unavailable: true, degraded: true, ...failure, ...metaBase, provider: "openrouter", model: PAID_MODEL })
          return
        }
        if (gate) for (const sentence of gate.finish()) show(sentence + " ")
        // Grounding guards (perfACT anti-hallucination) run on the complete
        // text: unbracket → place/prestige/title/version fixes → figures
        // allowlist. Voice repair runs after — the client's `replace` event
        // swaps the streamed draft for the finished answer.
        const g = applyGuards(correctVerifiedPresentationErrors(raw.trim()), job.guardFacts, job.allowed, job.askedFigures)
        let guardedText = g.text
        let repaired = 0
        let repair: RepairOutcome
        {
          const r = await repairStructure(job, guardedText, req)
          guardedText = r.text
          repaired = r.repaired
          repair = r.repair
        }
        let finalText = readAloud(job.tier === 0 ? (voiceRepair(guardedText) || guardedText).replace(/\[(?:beat|breath)\]|\(pause\)/gi, ' ') : blendSpoken(voiceRepair(guardedText) || guardedText) || guardedText) || guardedText
        // Optional post-generation fact-check: the model only POINTS at
        // unsupported claims; code does the replacement, so the fix is
        // guaranteed. Env-gated (costs one light call) like perfACT's
        // PERFACT_VERIFY.
        let verified = 0
        if (process.env.KOMPAS_VERIFY === "1" && !degraded && job.factsText && job.orKey) {
          try {
            const v = await verifyAnswer(
              (s, u) => verifyGenerate(job.orKey as string, s, u, signal),
              job.factsText, finalText,
            )
            if (v?.text) { verified = v.fixed; finalText = v.text }
          } catch { /* the guarded answer stands */ }
        }
        finalText = correctVerifiedPresentationErrors(finalText)
        const settled = await finishSpoken(job, finalText)
        if (settled.providerError || !settled.text.trim()) {
          const seed = settled.providerError || isProviderErrorAnswer(finalText) || isProviderErrorAnswer(raw)
            ? spokenSeed(job.resume)
            : (finalText || raw)
          const filled = expandToBand(seed, levelContract(job.level, job.question), job.packText || job.resume || "", job.question, String(job.resume || ""), true)
            .replace(/\b(?:Error:\s*)?429 Too Many Requests\.?\s*/gi, "")
            .replace(/\bProvider returned error\.?\s*/gi, "")
            .trim()
          if (filled && !isProviderErrorAnswer(filled)) {
            finalText = filled
          } else {
            emit({ type: "done", unavailable: true, ...answerFailure(lastErr || "openrouter 502 blocked"), ...metaBase, provider: "openrouter", model: servedModel || PAID_MODEL })
            return
          }
        } else {
          finalText = settled.text
        }
        // Speed r6: an opener already on screen stays at the front of the final answer (once). It is a verbatim line from
        // the user's own experience sources, so it adds no claim the guards have not already accepted.
        if (opener) finalText = withOpener(finalText, opener)
        if (job.resumeState && job.resumeState !== "grounded") finalText = enforceResumeState(finalText, job.resumeState).text
        finalText = dropOffTopicResume(job.question, job.jd || "", keepSpokenOpening(onScreen, keepLongerAnswer(raw.trim(), finalText, job.question, job.jd || "")))
        finalText = coverLevelBand(job.level, job.question, await extendLevelOnce(job, finalText, signal), job.resume || "")
        if (!String(raw || "").trim() && earlyDraft && wordCount(finalText) < wordCount(earlyDraft)) finalText = earlyDraft
        repair = settleRepair(job, repair, finalText)
        // Personal history is held back until guards have run. Even if unchanged,
        // it must be emitted now because no provisional deltas were sent.
        if (mustEmitFinalReplacement(job.streamPolicy, finalText, raw)) {
          if (!timing.visible_first_ms && finalText) timing.visible_first_ms = Date.now() - startedAt
          emit({ type: "replace", text: finalText })
        }
        emit({
          type: "done", degraded, guarded: g.guarded, verified, repaired, repair, groundingTimedOut: job.groundingTimedOut,
          card: { ...toCard(finalText, job.format || "script_bullets", job.lengthPref), title: titler.title || fallbackTitle(job.question) },
          precision: { coverage: questionCoverage(job.question, finalText), flags: [...spokenQualityFlags(job.question, finalText), ...notebookCausalFlags(job.question, finalText), ...tangentSignals(job.question, finalText).map(t => `off-topic-jargon:${t}`), ...missingNamedQuestionTerms(job.question, finalText).map(t => `missing-named-term:${t}`)] },
          ledger: job.ledger,
          ...metaBase, provider: servedProvider, model: servedModel,
          timing: { ...timing, total_ms: Date.now() - startedAt },
        })
      } finally {
        cleanup()
        try { controller.close() } catch { /* already closed */ }
      }
    },
  })
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
      "Cache-Control": "no-store",
    },
  })
}

// Non-streaming answer: same lanes, one JSON body. Kept for non-browser callers.
async function jsonAnswer(req: NextRequest, job: AnswerJob): Promise<NextResponse> {
  const { signal, cleanup } = laneSignal(req, 55000)
  let raw = ""
  let lastErr = ""
  let servedModel = ""
  let servedProvider = "openrouter"
  let jsonTitle = ""
  try {
    // Owner, 22 Nov 2026: no delay — it must work directly when someone
    // starts using it. Try OpenAI FIRST so a press answers in seconds
    // instead of burning time on dead OpenRouter lanes and their retries.
    if (!raw.trim() && !signal.aborted) {
      const openaiKey = (process.env.OPENAI_API_KEY || process.env.OPEN_API_KEY || "").trim()
      if (openaiKey) {
        try {
          const openaiText = await callOpenAI(openaiKey, modelFor("openai", "light"), {
            keys: resolveKeys({}), tier: "light", system: job.system, maxTokens: 4096, user: job.userText,
          }, [{ role: "user", content: job.userText }])
          if (openaiText.trim()) {
            const split = splitTitle(openaiText.trim())
            raw = split.body
            jsonTitle = split.title
            lastErr = ""
            servedModel = modelFor("openai", "light")
            servedProvider = "openai"
          }
        } catch (e) {
          lastErr = lastErr || String((e as Error)?.message || e).slice(0, 160)
        }
      }
    }
    if (!raw.trim() && job.orKey) {
      const runLane = async (model: string) => {
        const began = Date.now()
        try {
          const r = await fetchOpenRouter(job.orKey as string, model, job.system, job.userText, job.plan.maxTokens, signal)
          const split = splitTitle(r.text)
          raw = split.body
          jsonTitle = split.title
          servedModel = model
          lastErr = ""
          recordLane(model, true, r.usage, began)
        } catch (e) {
          lastErr = String((e as Error)?.message || e).slice(0, 200)
          recordLane(model, false, undefined, began, statusOf(lastErr))
        }
      }
      const attempt = async () => {
        const { lanes, blockedNote } = openLanes(job)
        if (blockedNote && !lastErr) lastErr = blockedNote
        for (const m of lanes) { if (raw || signal.aborted) break; await runLane(m) }
      }
      await attempt()
      if (!raw.trim() && isRateLimit(lastErr)) {
        const wait = retryMs(lastErr)
        if (wait > 0 && wait <= 15000) { await sleep(wait + 300); await attempt() }
      } else if (!raw.trim() && isRetryable(lastErr)) {
        for (const wait of [2000, 4000]) {
          if (raw.trim() || signal.aborted || !isRetryable(lastErr)) break
          await sleep(wait)
          await attempt()
        }
      }
      if (!raw.trim() && !signal.aborted) {
        const groqKey = resolveKeys({}).groq
        if (groqKey) {
          try {
            const groqText = await cheapGroqAnswer(groqKey, job.system, job.userText, signal)
            if (groqText.trim()) {
              raw = groqText.trim()
              lastErr = ""
              servedModel = /gpt-oss/i.test(process.env.GROQ_MODEL_HEAVY || "") ? "llama-3.1-8b-instant" : (process.env.GROQ_MODEL_HEAVY || "llama-3.1-8b-instant")
              servedProvider = "groq"
            }
          } catch (e) {
            lastErr = lastErr || String((e as Error)?.message || e).slice(0, 160)
          }
        }
      }
      // Direct OpenAI fallback (owner: "OpenAI is enough for now"): the vault
      // checklist gates OpenAI out of callLLM for kompas:answer by default
      // (defaultUse for openai is resume-only), so read the env key directly
      // and call OpenAI, bypassing that gate. Same Kompas system prompt.
      if (!raw.trim() && !signal.aborted) {
        const openaiKey = (process.env.OPENAI_API_KEY || process.env.OPEN_API_KEY || "").trim()
        if (openaiKey) {
          try {
            const openaiText = await callOpenAI(openaiKey, modelFor("openai", "light"), {
              keys: resolveKeys({}), tier: "light", system: job.system, maxTokens: 4096, user: job.userText,
            }, [{ role: "user", content: job.userText }])
            if (openaiText.trim()) {
              raw = openaiText.trim()
              lastErr = ""
              servedModel = modelFor("openai", "light")
              servedProvider = "openai"
            }
          } catch (e) {
            lastErr = lastErr || String((e as Error)?.message || e).slice(0, 160)
          }
        }
      }
      // Direct-provider fallback (fastest/lightweight first): same Kompas system
      // prompt through callLLM, so the answer keeps the levels, length bands and
      // human read-aloud shape even when OpenRouter and Groq are both down.
      if (!raw.trim() && !signal.aborted) {
        try {
          const direct = await callLLM({
            keys: resolveKeys({}), purpose: "kompas:answer", tier: "light",
            system: job.system, user: job.userText, maxTokens: 4096, timeoutMs: 15000,
          })
          if (direct.text.trim()) {
            raw = direct.text.trim()
            lastErr = ""
            servedModel = direct.model
            servedProvider = direct.provider
          }
        } catch (e) {
          lastErr = lastErr || String((e as Error)?.message || e).slice(0, 160)
        }
      }
    } else { lastErr = "openrouter 503 missing paid key" }
  } finally { cleanup() }
  if (!raw.trim()) {
    const local = localSpokenAnswer(job.question, `${job.resume || ""}\n${job.sourceText || ""}`)
    if (local) { raw = local; lastErr = ""; servedModel = "local-resume"; servedProvider = "local" }
  }
  if (!raw.trim()) {
    raw = expandToBand(spokenSeed(job.resume), levelContract(job.level, job.question), job.packText || job.resume || "", job.question, String(job.resume || ""), true)
    if (raw.trim()) { lastErr = ""; servedModel = "pack-fill"; servedProvider = "local" }
  }
  const degraded = !raw.trim()
  if (degraded) {
    const failure = answerFailure(lastErr)
    return NextResponse.json({ ...failure, provider: "openrouter", model: PAID_MODEL }, { status: failure.status === 403 ? 503 : failure.status, headers: NO_STORE })
  }
  // Grounding guards before voice repair: unbracket → place/prestige/title/
  // version fixes → figures allowlist. Then the optional fact-check.
  const g = applyGuards(correctVerifiedPresentationErrors(raw.trim()), job.guardFacts, job.allowed, job.askedFigures)
  let guardedText = g.text
  let repaired = 0
  let repair: RepairOutcome
  {
    const r = await repairStructure(job, guardedText, req)
    guardedText = r.text
    repaired = r.repaired
    repair = r.repair
  }
  let out = readAloud(job.tier === 0 ? (voiceRepair(guardedText) || guardedText).replace(/\[(?:beat|breath)\]|\(pause\)/gi, ' ') : blendSpoken(voiceRepair(guardedText) || guardedText) || guardedText) || guardedText
  let verified = 0
  if (process.env.KOMPAS_VERIFY === "1" && !degraded && job.factsText && job.orKey) {
    try {
      const v = await verifyAnswer(
        (s, u) => verifyGenerate(job.orKey as string, s, u, signal),
        job.factsText, out,
      )
      if (v?.text) { verified = v.fixed; out = v.text }
    } catch { /* the guarded answer stands */ }
  }
  out = correctVerifiedPresentationErrors(out)
  const settled = await finishSpoken(job, out)
  if (settled.providerError || !settled.text.trim()) {
    const failure = answerFailure(lastErr || "openrouter 502 blocked")
    return NextResponse.json({ ...failure, quiet: true }, { status: failure.status, headers: NO_STORE })
  }
  out = settled.text
  if (job.resumeState && job.resumeState !== "grounded") out = enforceResumeState(out, job.resumeState).text
  out = dropOffTopicResume(job.question, job.jd || "", out)
  repair = settleRepair(job, repair, out)
  // Owner, 22 Nov 2026 (Round 15): the Kompas web session calls /api/answer
  // with stream:false, so it runs jsonAnswer — which NEVER called
  // gateDisplayedAnswer. Every refusal strip, verbatim-paste drop, and
  // tag-fragment fix in the gate (Rounds 12-14) applied only to the stream
  // path, while the session's displayed text came from here, unshaped. That
  // is why Q5/Q10 refusals and Q1/Q3 pasted bullets survived every fix that
  // passed locally. Run the same gate here so both paths shape identically.
  try {
    const gated = gateDisplayedAnswer({ question: job.question, raw: out, source: job.sourceText || "", resume: job.resume || "", jd: job.jd || "", previous: job.previousAnswer || "" })
    if (gated.text.trim()) out = gated.text
  } catch { /* the settled answer stands */ }
  out = coverLevelBand(job.level, job.question, await extendLevelOnce(job, out, signal), job.resume || "")
  if (!out.trim()) return NextResponse.json({ error: "Nothing to answer.", quiet: true }, { status: 400, headers: NO_STORE })
  void lastErr
  return NextResponse.json({
    text: out,
    card: { ...toCard(out, job.format || "script_bullets", job.lengthPref), title: jsonTitle || fallbackTitle(job.question) },
    title: jsonTitle || fallbackTitle(job.question),
    controls: job.controls,
    format: job.format || "script_bullets",
    resumeState: job.resumeState,
    transcriptClipped: !!job.transcriptClipped,
    polished: true,
    precision: { coverage: questionCoverage(job.question, out), flags: [...spokenQualityFlags(job.question, out), ...notebookCausalFlags(job.question, out), ...tangentSignals(job.question, out).map(t => `off-topic-jargon:${t}`), ...missingNamedQuestionTerms(job.question, out).map(t => `missing-named-term:${t}`)] },
    degraded,
    groundingTimedOut: job.groundingTimedOut,
    guarded: g.guarded,
    verified,
    repaired,
    repair,
    ledger: job.ledger,
    meta: {
      engine: "marketfit", provider: servedProvider, model: servedModel,
      interviewer: job.level, level: job.level, tier: job.tier, kind: job.plan.kind, words: wordCount(out),
      routed: job.projectId,
      timing: { total_ms: Date.now() - job.startedAt },
    },
  }, { headers: NO_STORE })
}

/** Confirm and evidence-stop use the card the page already has. No new chrome, no generation call. */
function routeDecisionResponse(stream: boolean, lane: JevRoute): Response | NextResponse {
  if (lane.action === "confirm") {
    if (stream) {
      const body = `data: ${JSON.stringify({ type: "meta", route: lane })}\n\ndata: ${JSON.stringify({ type: "replace", text: HONEST_LINE })}\n\ndata: ${JSON.stringify({ type: "done", route: lane, text: HONEST_LINE })}\n\n`
      return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" } })
    }
    return NextResponse.json({
      text: HONEST_LINE,
      polished: false,
      degraded: false,
      route: lane,
      meta: { engine: "marketfit", provider: "code", model: "" },
    }, { headers: NO_STORE })
  }
  const skipped = lane.reason === "out-of-lane" ? "logistics" : "evidence"
  if (stream) {
    const quiet = `data: ${JSON.stringify({ type: "meta", noQuestion: true, skipped, route: lane })}\n\ndata: ${JSON.stringify({ type: "done", noQuestion: true, skipped, route: lane })}\n\n`
    return new Response(quiet, { headers: { "content-type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" } })
  }
  return NextResponse.json({ noQuestion: true, skipped, route: lane }, { headers: NO_STORE })
}

function screenEventStream(line: string): Response {
  const body = `data: ${JSON.stringify({ type: "delta", text: line })}\n\ndata: ${JSON.stringify({ type: "done", text: line })}\n\n`
  return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" } })
}

function resumeOnBody(body: Record<string, unknown>): string {
  const prep = body.prep && typeof body.prep === "object" ? body.prep as Record<string, unknown> : {}
  const direct = typeof body.resume === "string" ? body.resume : ""
  const nested = typeof prep.resume === "string" ? prep.resume : ""
  return (direct || nested).slice(0, 20000)
}

/** One streaming read of a shared-tab frame. No second extraction hop. */
async function answerScreenFrame(request: NextRequest, body: Record<string, unknown>): Promise<Response> {
  const image = screenImage(body.screenImage)
  if (!image) return screenEventStream(SCREEN_FALLBACK_UNREADABLE)
  const key = (await keysFor("kompas:screen", () => resolveKeys({}))).openrouter
  if (!key) return screenEventStream(SCREEN_FALLBACK_UNAVAILABLE)
  const model = process.env.OPENROUTER_MODEL_SCREEN || "google/gemini-2.5-flash"
  const resume = resumeOnBody(body)
  const asked = str(body.question, 2000)
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (o: Record<string, unknown>) => {
        try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(o)}\n\n`)) } catch { /* client gone */ }
      }
      let raw = ""
      try {
        const res = await fetch(OR_URL, {
          method: "POST",
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(25000)]),
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-title": "MarketFit" },
          body: JSON.stringify({
            model, temperature: 0.2, max_tokens: 900, stream: true,
            messages: [
              { role: "system", content: screenReadPrompt() },
              { role: "user", content: [
                { type: "text", text: asked || "Read the frame and answer what it shows." },
                { type: "image_url", image_url: { url: image } },
              ] },
            ],
          }),
        })
        if (!res.ok || !res.body) {
          send({ type: "delta", text: SCREEN_FALLBACK_UNAVAILABLE })
          send({ type: "done", text: SCREEN_FALLBACK_UNAVAILABLE })
          return
        }
        await pumpSSE(res.body, (j) => {
          const d = j.choices?.[0]?.delta?.content
          if (typeof d === "string" && d) { raw += d; send({ type: "delta", text: d }) }
        })
        const honest = applyHonestyGate({ question: asked || raw, answer: raw, resume })
        const fixed = correctTerraform(honest.text, raw)
        if (fixed && fixed !== raw) send({ type: "replace", text: fixed })
        send({ type: "done", text: fixed || raw })
      } catch {
        if (!raw) send({ type: "delta", text: SCREEN_FALLBACK_UNAVAILABLE })
        send({ type: "done", text: raw || SCREEN_FALLBACK_UNAVAILABLE })
      } finally {
        try { controller.close() } catch { /* already closed */ }
      }
    },
  })
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" } })
}

/** Internal entry point: callers must verify the channel identity before invoking. */
export async function answerForVerifiedUser(request: NextRequest, user: { id: string }) {
  const startedAt = Date.now()
  if (!user?.id) return NextResponse.json({ error: "Sign in again to use this." }, { status: 401, headers: NO_STORE })
  const limited = checkRateLimit(`kompas-answer:${user.id}`, { max: 60, windowMs: 60_000 })
  if (!limited.ok) return NextResponse.json({ error: "Too much at once. Wait a moment." }, { status: 429, headers: NO_STORE })

  let body: Record<string, unknown>
  try { body = await request.json() } catch {
    return NextResponse.json({ error: "Nothing to answer." }, { status: 400, headers: NO_STORE })
  }

  // Deterministic question detection needs neither storage nor a provider call.
  // The code gates (src/lib/kompasAnswer.ts deriveByCode) are the ones the baseline contract replays.
  if (body.deriveOnly) {
    const clean = deriveByCode(str(body.question, 5000), body.history, body.reask === true)
    if (clean === null) return NextResponse.json({ noQuestion: true }, { headers: NO_STORE })
    if (clean) return NextResponse.json({ derived: clean, derivedBy: "code" }, { headers: NO_STORE })
  }

  // deriveOnly: the frontend asking "was that a question?" — cheapest first.
  // Gate 1 (code): speaker-aware — no Them: line and no ask pattern = no question.
  // Gate 2 (code): the transcript reduces to one clean question → extract verbatim.
  // Gate 3 (model): consolidated derivation with speaker labels.
  /** Code gates first, then the model derive with its retry and local fallback. Shared by deriveOnly and the one-hop path. */
  async function deriveQuestion(paidKey: string, body: Record<string, unknown>, signal: AbortSignal): Promise<{ derived: string; derivedBy?: string } | { noQuestion: true }> {
    const heard = str(body.question, 5000)
    // Newest context, not the oldest 900 characters of the window.
    const earlier = tailWindow(body.transcript, 4000).text
    const clean = deriveByCode(heard, body.history, body.reask === true)
    if (clean === null) return { noQuestion: true }
    if (clean) return { derived: clean, derivedBy: "code" }
    // Gap B2: a failed or timed-out model call is retried once, then formed locally; it is never a silent "no question".
    return deriveWithFallback(async (timeoutMs) => {
      const { text } = await fetchOpenRouter(paidKey, PAID_MODEL, DERIVE_SYSTEM,
        `${earlier ? `EARLIER (already answered — context only):\n${earlier}\n\n` : ""}HEARD:\n${heard}`,
        500, AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]))
      return text
    }, heard)
  }

  // Preflight and model derivation are the only turns that need a provider before the question is known.
  if (body.preflight === true || body.deriveOnly) {
    const keysPromise = keysFor("kompas:answer", () => resolveKeys({}))
    keysPromise.catch(() => { /* awaited below; a failure there surfaces exactly as before */ })
    const paidKeyNow = async () => (await keysPromise).openrouter || resolveKeys({}).openrouter
    const NO_KEY = () => NextResponse.json({ error: "Paid OpenRouter is not configured.", code: "OPENROUTER_NOT_CONFIGURED" }, { status: 503, headers: NO_STORE })
    if (!(await paidKeyNow())) return NO_KEY()
    if (body.preflight === true) {
      // Do not call a model here. A readiness round-trip was racing the live
      // answer and the stream came back empty. The next real answer is the warm-up.
      return NextResponse.json({ ready: true, warming: true, provider: "openrouter", model: PAID_MODEL, checkedAt: Date.now() }, { headers: NO_STORE })
    }
    const paidKey = (await paidKeyNow()) as string
    const outcome = await deriveQuestion(paidKey, body, request.signal)
    return NextResponse.json(outcome, { headers: NO_STORE })
  }

  // One hop (Parakeet report §4.2): `derive: true` on the answer request derives the question here instead of a separate
  // deriveOnly round trip. The derived title goes out first in the stream's meta event (`derived`).
  if (wantsInlineDerive(body)) {
    const inlineKey = (await keysFor("kompas:answer", () => resolveKeys({}))).openrouter || resolveKeys({}).openrouter
    if (!inlineKey) return NextResponse.json({ error: "Paid OpenRouter is not configured.", code: "OPENROUTER_NOT_CONFIGURED" }, { status: 503, headers: NO_STORE })
    const outcome = await deriveQuestion(inlineKey, body, request.signal)
    if ("noQuestion" in outcome) {
      const quiet = `data: ${JSON.stringify({ type: "meta", noQuestion: true })}\n\ndata: ${JSON.stringify({ type: "done", noQuestion: true })}\n\n`
      if (body.stream) return new Response(quiet, { headers: { "content-type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" } })
      return NextResponse.json({ noQuestion: true }, { headers: NO_STORE })
    }
    body = { ...body, derived: outcome.derived, pinned: outcome.derivedBy === "code", derivedBy: outcome.derivedBy || "model" }
  }

  if (typeof body.screenImage === "string" && body.screenImage.startsWith("data:image/")) {
    return answerScreenFrame(request, body)
  }

  const heardAll = str(body.question, 4000)
  // A pinned title yields to a newer, different interviewer ask; placeholder sentinels never pin (Parakeet report §4.1).
  const unpin = unpinStale({ heard: heardAll, derived: str(body.derived, 4000), pinned: body.pinned === true, again: body.again === true || body.keptRetry === true })   // keptRetry: the page re-sends a real title after a one-hop noQuestion; keep it pinned
  if (unpin.unpinned) body = { ...body, derived: unpin.derived, pinned: false }
  const asked = str(body.derived, 4000)
  // The card already shows the question when the client pins it. A ramble still
  // yields to the ask inside that line. "Okay" stays unanswered. Anything else
  // typed or heard is the question — dropping it left the card on the previous answer.
  const again = body.again === true
  const sessionMemory = readSessionMemory(body.memory)
  let question = latestInterviewerAsk(questionForAnswer(heardAll, asked, body.pinned === true, again, body.history))
  question = expandFollowUp(question, sessionMemory)
  // Owner rule 29 Oct: personal logistics is never answered, even on a re-press. Voice's clause-level
  // helper (kompasRelevance) runs first; the server helper (kompasLogistics) is a belt-and-braces backstop.
  // Salary, visa, address, relocation, availability, and notice return here, before keysFor and before any model call.
  const stripLogistics = (s: string) => serverWithoutLogistics(withoutLogistics(s))
  const skipped = question && !stripLogistics(question) ? "logistics" : undefined; if (skipped) question = ""
  if (!question) {
    const quiet = `data: ${JSON.stringify({ type: "meta", noQuestion: true, skipped })}\n\ndata: ${JSON.stringify({ type: "done", noQuestion: true, skipped })}\n\n`
    if (body.stream) {
      return new Response(quiet, { headers: { "content-type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" } })
    }
    return NextResponse.json({ noQuestion: true, skipped }, { headers: NO_STORE })
  }
  question = stripLogistics(question) || question   // "What is your visa status and tell me about PAM": only PAM is answered

  // Speed r6: on an answer turn the key vault is read WHILE the question, sources, dossier race and prompt are prepared
  // (awaited just before the answer is built), instead of before all of it. Same keysFor, same 4 s ceiling, same
  // fail-closed rule for paid keys and the same 503 when no key. Logistics already returned above.
  const keysPromise = keysFor("kompas:answer", () => resolveKeys({}))
  keysPromise.catch(() => { /* awaited below; a failure there surfaces exactly as before */ })
  const paidKeyNow = async () => (await keysPromise).openrouter || resolveKeys({}).openrouter
  const NO_KEY = () => NextResponse.json({ error: "Paid OpenRouter is not configured.", code: "OPENROUTER_NOT_CONFIGURED" }, { status: 503, headers: NO_STORE })

  const config = (body.config && typeof body.config === "object" ? body.config : {}) as Record<string, unknown>
  // The active sources take precedence over an older profile or generated Q&A.
  // Never make a grounded live turn wait for three remote dossier reads.
  const suppliedResume = str(config.resume, 60000) || str(body.resume, 60000)
  const packId = str(body.packId, 80)
  const pack = getPack(packId)
  let resumeSrc = personaResume(suppliedResume)
  resumeSrc = ownerResumeForPack(resumeSrc, packId)
  const jdSrc = str(config.jd, 8000)
  const docsSrc = str(config.documents, 8000)
  const packAudio = /^https?:\/\/\S+$/i.test(str(body.notebookLmUrl, 500)) ? str(body.notebookLmUrl, 500) : ""
  const packText = pack ? packGrounding(pack, sanitizePackNotes(body.packNotes), packAudio) : ""
  const docsForPack = packText ? `${docsSrc}\n\n${packText}`.slice(0, 24000) : docsSrc
  let grounding = ""
  // A timed-out dossier read used to collapse to "" exactly like a genuinely
  // empty dossier, so the answer proceeded as if no dossier existed and
  // nothing marked the gap. The races below now report which case it was:
  // a timeout is carried as a prompt note and a response flag, never silently.
  let generalDossierTimedOut = false
  let bibleTimedOut = false
  let bibleTimeoutNote = ""
  const askedPersonal = isPersonalEvidenceQuestion(classify(question).tier, question)
  if (!resumeSrc && !docsSrc && askedPersonal) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const raced = await Promise.race([
        dossierContext(hashUserId(user.id), "general").then((v) => ({ v, timedOut: false })),
        new Promise<{ v: string; timedOut: boolean }>((resolve) => { timer = setTimeout(() => resolve({ v: "", timedOut: true }), 300) }),
      ])
      grounding = raced.v
      generalDossierTimedOut = raced.timedOut
    } catch { /* optional historical context must not block a live turn */ }
    finally { if (timer) clearTimeout(timer) }
  }
  const interviewer = str(body.level, 80) || str(config.level, 80) || str(body.interviewer, 40) || str(config.interviewer, 40) || "engineer"
  // The answering LEVEL (owner, 22 Oct 2026: exactly three levels). The client
  // sends the level the user has selected RIGHT NOW on every request, so a
  // level switch changes the very next answer — nothing is pinned at session
  // start. A top-level level field is the same control as config.level.
  const level = answerLevel(body.level ?? config.level ?? body.interviewer ?? config.interviewer, interviewer)
  const prep = (body.prep && typeof body.prep === "object" ? body.prep : {}) as Record<string, unknown>
  if (!resumeSrc) { prep.identity = ""; prep.projects = ""; }
  // The 90 s window is kept from its newest end; the old head-first 4,000-character clip dropped the newest speech.
  const transcriptWindow = tailWindow(body.transcript)
  const transcript = transcriptWindow.text
  // Mid-call controls are read from this request's config, so a change applies to the very next card.
  const cardControls = answerControls(config)
  const noResumeState = resumeState({ resume: resumeSrc, documents: docsSrc, dossier: grounding, personal: askedPersonal })
  const historyArr = Array.isArray(body.history) ? body.history : []
  const history = formatInterviewHistory(historyArr)
  // An earlier ASR/turn extractor may trim constraints or attach old
  // history to a "which of those?" question. When the current raw utterance
  // contains its own clear ask, recover that before all ranking/repair steps.
  // Mixed speaker-labelled transcripts still use the derived isolated ask.
  const sameTurn = asked || heardAll
  const sameTurnKernel = questionKernel(sameTurn)
  const hasSpeakerLabels = /(?:^|\n)\s*(?:You|Them|Interviewer):/mi.test(sameTurn)
  const clearlyAsked = /^(?:what|which|who|why|how|where|when|can|could|would|will|do|does|did|have|has|are|is|tell|describe|explain|give|walk|share|highlight|suppose|imagine|assume|if|given|consider)\b/i.test(sameTurnKernel.ask)
  const originalTurnAsk = !hasSpeakerLabels && clearlyAsked ? serverWithoutLogistics(withoutLogistics(sameTurn)) || question : question
  const rediscovered = rediscoverRelevance(originalTurnAsk, history)
  const retrievedList = Array.isArray(body.retrieved)
    ? body.retrieved.map((r) => str(r, 500)).filter(Boolean)
    : []
  const retrieved = retrievedList.slice(0, 4).join("\n")

  // perfACT's answering intelligence: classify → tier rule → length plan. (A topic-less follow-up was already glued to
  // the previous question in code by questionForAnswer.)
  // The normalized ask, not background keyword baggage, controls tier,
  // source selection, word budget, repair checks and named-term verification.
  // Preserve the full current-turn utterance separately for its real constraints.
  const originalAsk = originalTurnAsk
  const { tier, why } = classify(rediscovered.currentAsk || question)
  // Minimal intro triggers ("intro") get a canonical question so the model
  // generates a spoken self-introduction instead of echoing the trigger.
  question = canonicalQuestion(rediscovered.currentAsk || question, tier)
  // The question's own register decides how deep ANY level may go: a concept
  // question (define / compare / what-is) is answered abstractly, a practice
  // question (his work, a scenario, a deep example) takes the level's depth.
  let register = questionRegister(question, tier)
  const focus = focusPlan(question, tier, level)
  const plan = lengthPlan(tier, question, level, {
    difficulty: str(config.difficulty, 20) || undefined,
    length: str(config.length, 20) || undefined,
    register,
  })
  if (cardControls.length === "long") {
    const band = visibleLengthBand(question)
    if (plan.words < band.aim) {
      plan.words = band.aim
      plan.secs = [Math.round(plan.words * 0.8 / 2.5), Math.round(plan.words * 1.25 / 2.5)]
      plan.maxTokens = Math.min(4000, Math.max(1400, Math.round(plan.words * 2.6) + 900))
    }
  }
  const desktopPolicy = config.responseCalibration === "three-level-v1" ? desktopResponsePolicy(level, question) : null
  const desktopWire = desktopPolicy ? desktopDelivery(desktopPolicy, level, question) : null // lens r4: OFF unless KOMPAS_DESKTOP_LENS=on
  const webPivot = desktopWire ? "" : webPivotLine(question, level) // Lens 3D/4D on web: "" unless KOMPAS_DESKTOP_LENS=on
  if (desktopPolicy) register = desktopPolicy.kind === "experience" || desktopPolicy.kind === "implementation" || desktopPolicy.kind === "topic" ? "practice" : "concept"
  if (desktopPolicy && tier !== 0 && plan.kind !== "code") {
    plan.words = desktopPolicy.words
    plan.secs = [Math.round(plan.words * 0.8 / 2.5), Math.round(plan.words * 1.25 / 2.5)]
    plan.maxTokens = Math.min(4000, Math.max(600, Math.round(plan.words * 2.6) + 300))
  }
  // The real question sets the spoken word ceiling, overriding arbitrary
  // session depth and fixed technical quotas. Do not pad an already complete answer.
  if (plan.kind !== "code") {
    plan.words = applyFocusBudget(plan.words, focus)
    plan.secs = [Math.round(plan.words * 0.8 / 2.5), Math.round(plan.words * 1.25 / 2.5)]
    plan.maxTokens = Math.min(plan.maxTokens, Math.max(600, Math.round(plan.words * 2.6) + 350))
  }
  const sourceText = [resumeSrc, jdSrc, docsSrc].filter(Boolean).join("\n")
  const spokenLevel = level === "architect" || level === "director" ? level : "engineer"
  const spokenCut = dissectQuestion(question, sourceText)
  const spokenShape = spokenCut.shape
  cardControls.format = formatForBand(lengthKind(question, spokenShape), question) === "script_bullets" ? "script_bullets" : "full_script"
  if (plan.kind !== "code") {
    // The dissected band already carries the multi-part scale, so a five-part design ask is not cut at a one-part ceiling.
    const band = spokenCut.modes[spokenLevel] || modeBand(spokenShape, spokenLevel)
    const briefIntro = spokenShape === "intro" && /\b(?:brief|briefly|quick|short|30 seconds|one minute)\b/i.test(question)
    plan.words = briefIntro ? Math.max(24, Math.round(band.targetWords * 0.6)) : band.targetWords
    if (cardControls.length === "long") plan.words = 150
    else if (cardControls.length === "short") plan.words = Math.max(16, Math.round(plan.words * 0.65))
    plan.secs = [Math.round(plan.words * 0.8 / 2.5), Math.round(plan.words * 1.25 / 2.5)]
    plan.maxTokens = Math.min(4000, Math.max(500, Math.round(plan.words * 2.6) + 240))
    const levelBand = levelContract(level, question)
    plan.words = levelBand.target
    plan.maxTokens = levelBand.maxTokens
    plan.secs = [Math.round(plan.words * 0.8 / 2.5), Math.round(plan.words * 1.25 / 2.5)]
  }
  // Depth calibration inside the practice register: match the answer's focus
  // to the question's depth. A surface question gets a direct answer; a deep
  // scoped question gets a focused deep dive. (Concept questions are governed
  // by the level block below, which caps them abstract at every level.)
  const qDepth = questionDepth(question)
  const depthGuidance = register === "concept" ? ""
    : qDepth < 0.75
    ? "ANSWER CALIBRATION: This is a surface-level question. Answer directly and briefly. Do not expand into a deep technical narrative — match the question's scope."
    : qDepth > 1.25
    ? "ANSWER CALIBRATION: This is a deep, scoped question. Go deep on the specific angle asked — concrete details, trade-offs, and real constraints. Stay focused on what was asked, don't broaden."
    : ""
  const personalEvidence = isPersonalEvidenceQuestion(tier, question)
  const storyMode = rediscovered.intent === "experience-story" || (rediscovered.intent === "follow-up" && tier === 3)
  const includeStoryContext = personalEvidence && storyMode && tier !== 0
  const includeHistoryContext = rediscovered.contextRelation === "follow-up" || rediscovered.intent === "experience-story"
  const rule = tierRule(tier, level)
  // 27 question archetypes (perfACT _shapes.js): first-win structural instruction.
  const shape = tier === 0 || !["scenario","technical-process","experience-story","follow-up"].includes(focus.intent) ? "" : pickShape(question, tier, grounding + " " + str(prep.projects, 2000))
  // perfACT's rotation ledger (client-carried): the frontend sends its ledger
  // with every turn and stores the one returned, so a session never retells
  // the same story, bottleneck or angle. Route this question to a project by
  // term overlap + least-recently-used, preferring an untold story for STAR.
  const ledger = normLedger(body.ledger)
  const ledgerProjects = toLedgerProjects(prep.projects)
  const banked = matchBank(question, prep.questions)
  let projectId: string | null = null
  let bott = ""
  let angle = ""
  if (personalEvidence && storyMode && tier !== 0 && ledgerProjects.length) {
    const routed = pickProject(question, tier, ledger, ledgerProjects, banked?.projectId)
    projectId = routed.id
    const project = ledgerProjects.find((p) => p.id === routed.id) || null
    bott = pickBottleneck(project, ledger)
    angle = pickAngle(ledger)
    commit(ledger, routed.id, angle, bott, tier)
  } else if (register === "practice" && tier !== 0) {
    // Non-story practice turns (technical deep-dives, scenarios): the angle
    // ledger still advances, so a re-ask rotates to a fresh view instead of
    // re-serving the same telling. No project routing here — project and
    // story accounting stay with story turns, and a practice turn needs no
    // prep projects to rotate; only the angle moves.
    angle = pickAngle(ledger)
    recordAngle(ledger, angle)
  }
  const routedProject = projectId ? ledgerProjects.find((p) => p.id === projectId) || null : null
  const toldNames = Object.keys(ledger.story)
    .filter((k) => k !== projectId)
    .map((k) => ledgerProjects.find((p) => p.id === k)?.title || k)
    .filter(Boolean)

  // Re-asks retain the question-calibrated plan; repeatQuestionGuidance preserves scope.

  // perfACT's resume intelligence: the resume is where the specifics live
  // (employer, tools, platforms). TF-IDF digest fitted to THIS question so
  // the model sees the right experience — a naive head-cut of a long resume
  // holds only the summary and skills, never the experience section.
  // Complements the dossier (the growing store); this is the fitted excerpt.
  const resumeText = resumeSrc
  let resumeFacts = ""
  if (resumeText && resumeText.length > 200) {
    const rr = sessionFacts(resumeSrc, docsSrc).roles
    const aliasLines = employerAliases(
      rr.employers,
      `${question}\n${transcript}`,
    ).map(
      (a) => `SAME EMPLOYER: "${a.said}" (as said in this interview) is the resume's "${a.resume}" — you work there. Say "${a.said}".`,
    )
    const askForDigest = question // prior speech does not determine relevance ranking
    const digest = cachedDigest(resumeText, askForDigest, tier === 0 ? 14000 : plan.kind === "short" ? 1600 : 4600, tier === 0 ? "career" : "focused")
    // The TF-IDF digest drops the Certifications heading and can cut the list off by budget, so a
    // "What certifications do you hold?" ask made the model refuse ("I don't have a confirmed list")
    // even though the resume lists them. Pin the full list here so the model always sees it with
    // its heading; "(Preferred – pursuing)" lines mean pursued, not held.
    const certs = resumeCertifications(resumeText)
    resumeFacts = [
      rr.current ? `CURRENT ROLE (from the resume — use this exact title): ${rr.current}` : "",
      ...aliasLines,
      certs.length ? `CERTIFICATIONS (from the resume — these are the certifications he holds, unless marked pursuing): ${certs.join("; ")}` : "",
      `RESUME (${tier === 0 ? "career-wide evidence across supported roles" : "fitted to this question"}):\n${digest}`,
    ]
      .filter(Boolean)
      .join("\n")
  }

  // Source-grounded retrieval: the resume stays whole above; the most relevant labelled passages from all the user's
  // own sources are listed with fact IDs, or an honest "not in your sources" line with the closest real example.
  // Failsafe: any failure or no sources gives "" and the prompt is exactly as before.
  const groundingDocs: SourceDoc[] = sourceDocs({ resume: resumeSrc, jd: jdSrc, documents: docsForPack, dossier: grounding, savedQA: str(config.savedQA, 8000) })
  // Behavior 8 (r2): passages the last two answers already used are demoted unless the ask goes back to them.
  const recentAnswers = historyArr.slice(-2).map((h: unknown) => (h && typeof h === "object" ? String((h as Record<string, unknown>).a ?? (h as Record<string, unknown>).answer ?? "") : "")).filter(Boolean)
  const sourceRetrieval = retrievePassages(question, groundingDocs, answerPassageCount(), { recent: recentAnswers })
  // Route before any generation call. Logistics already returned above. Depth and audience
  // stay the values this turn already picked; the table only chooses go, confirm, or stop.
  const lane = routeAnswer({
    question,
    questionClass: focus.intent,
    retrieval: sourceRetrieval,
    confirmSurface: false,
    outOfLane: false,
    audience: level,
  })
  if (lane.action !== "go") return routeDecisionResponse(body.stream === true, lane)
  // r5: a false interviewer premise about the candidate is named so the model corrects it instead of accepting it
  const sourceBlock = [sourcePassagesPrompt(sourceRetrieval), premisePrompt(question, groundingDocs)].filter(Boolean).join("\n")
  // Two independent, bounded server-side retrieval lanes: active source-pair
  // dossier and history of immutable session minis. They need no LLM call.
  // The current resume/JD still govern every personal fact in the answer.
  let priorBibleContext = ""
  if (tier !== 0 && !["closing-question", "acknowledgement", "logistics"].includes(rediscovered.intent)) {
    let timerA: ReturnType<typeof setTimeout> | undefined
    let timerB: ReturnType<typeof setTimeout> | undefined
    try {
      const owner = hashUserId(user.id)
      const followUp = includeHistoryContext ? history.slice(-250) : undefined
      const [masterRaced, preparedRaced] = await Promise.all([
        Promise.race([
          import("@/lib/kompas-master-bible").then(m =>
            m.masterBibleContext(owner, question, { followUp, maxChars: 1600 })).catch(() => "").then((v) => ({ v, timedOut: false })),
          new Promise<{ v: string; timedOut: boolean }>(resolve => { timerA = setTimeout(() => resolve({ v: "", timedOut: true }), 110) }),
        ]),
        Promise.race([
          import("@/lib/kompas-dossier-store").then(m =>
            m.activePreparedDossierContext(owner, resumeSrc, jdSrc, question, {
              followUp, firstPerson: personalEvidence, maxChars: 1800,
            })).catch(() => "").then((v) => ({ v, timedOut: false })),
          new Promise<{ v: string; timedOut: boolean }>(resolve => { timerB = setTimeout(() => resolve({ v: "", timedOut: true }), 110) }),
        ]),
      ])
      const master = masterRaced.v
      const prepared = preparedRaced.v
      bibleTimedOut = masterRaced.timedOut || preparedRaced.timedOut
      const timeoutNotes = [
        masterRaced.timedOut ? "the earlier-session mini-dossier read timed out (110ms) and is not included" : "",
        preparedRaced.timedOut ? "the prepared dossier read timed out (110ms) and is not included" : "",
      ].filter(Boolean)
      bibleTimeoutNote = timeoutNotes.length
        ? `DOSSIER NOTE: ${timeoutNotes.join("; ")}. Answer from the resume, JD and sources provided; do not present dossier-specific project claims.`
        : ""
      priorBibleContext = [
        prepared ? "PREPARED SOURCE-BOUND DOSSIER (source references still require verification):\n" + prepared : "",
        master ? "EARLIER SESSION MINI-DOSSIERS (rehearsal and context, not independent proof of work):\n" + master : "",
      ].filter(Boolean).join("\n\n")
    } finally {
      if (timerA) clearTimeout(timerA)
      if (timerB) clearTimeout(timerB)
    }
  }

  const context = [
    // A code question must not inherit the level compression that collapsed a
    // Director answer into one inline line: the level block is crowned the
    // controlling spec, the Director guidance compresses the mechanism to one
    // line, and the ceiling counts spoken words. For a code ask the CODING
    // block is the controlling spec instead, and the fenced block sits outside
    // the spoken-word budget, so none of those lines compete with it.
    CODE_ASK_Q.test(question) ? `The listener is at ${ANSWER_LEVEL_NAME[level]}. For this code question, the CODING block below is the controlling spec; the level block does not compress the code.` : `The listener is at ${ANSWER_LEVEL_NAME[level]}. The level block below is the controlling spec for this answer's depth and register.`,
    CODE_ASK_Q.test(question) ? "" : tier === 0 ? `INTRODUCTION AUDIENCE: ${level}. Audience adjusts language and emphasis, not the career-wide scope. No step-by-step project reconstruction.` : levelGuidance(level, register),
    `LATEST ACTUAL QUESTION INTENT: ${rediscovered.intent}. Answer mode: ${rediscovered.answerMode}. The old perfACT tier is merely a shape hint: ${why} (tier ${tier}).`,
    storyMode || ["scenario","technical-process"].includes(rediscovered.intent) ? `DEEP QUESTION RULE: ${rule}` : "",
    (storyMode || /\b(?:tell me about|walk me through|how (?:do|would) you|prioriti[sz]e|incident)\b/i.test(question)) ? `NARRATIVE: ${NARRATIVE_LINE}` : "",
    `INTERVIEW MODE: ${modeBlock(tier, question, level)}`,
    shape && !CODE_ASK_Q.test(question) ? `ANSWER SHAPE (follow this structure): ${shape}` : "",
    level === "director" && !CODE_ASK_Q.test(question) ? DIRECTOR_OPENING : "",
    CODE_ASK_Q.test(question) ? `LENGTH CEILING: the fenced code block sits outside the spoken-word budget; any prose after it stays within ${plan.words} spoken words and the answer finishes when all asked parts are answered.` : levelContract(level, question).prompt,
    `ROLE FIRST: Answer this question for the role in the job description. Use a resume fact only when it is evidence for this question. Do not drag an unrelated platform from the resume into the answer. Do not invent an employer, a deployment, or a metric.`,
    depthGuidance,
    storyMode && tier !== 0 && routedProject
      ? `Only if the original sources corroborate it, anchor this answer in this generated project summary: ${routedProject.title}${routedProject.employer ? ` (${routedProject.employer})` : ""}. Do not switch projects mid-answer.`
      : "",
    storyMode && bott ? `Unverified generated bottleneck; use only if corroborated by original sources: ${bott}.` : "",
    (storyMode || register === "practice") && angle && tier !== 0 && plan.kind !== "code" ? `Fresh angle for this telling: ${angle}.` : "",
    includeStoryContext && tier !== 3 && toldNames.length
      ? `Stories already told this session — do not retell them: ${toldNames.join("; ")}.`
      : "",
    includeStoryContext && prep.identity ? `UNVERIFIED generated identity: ${str(prep.identity, 800)}` : "",
    includeStoryContext && prep.persona ? `Persona: ${str(prep.persona, 800)}` : "",
    includeStoryContext && prep.projects ? `UNVERIFIED generated project summaries: ${str(prep.projects, 2000)}` : "",
    includeStoryContext && grounding ? `Historical context (personal claims require original source corroboration):\n${grounding.slice(0, 4500)}` : "",
    generalDossierTimedOut ? "DOSSIER NOTE: the general dossier read timed out (300ms) and no dossier passages are included below. Answer from the resume, JD and sources provided; do not present dossier-specific project claims." : "",
    priorBibleContext ? `${priorBibleContext}` : "",
    bibleTimeoutNote ? bibleTimeoutNote : "",
    resumeFacts ? `${resumeFacts}` : "",
    tier !== 0 && jdSrc && !["closing-question","acknowledgement","definition","logistics"].includes(rediscovered.intent) ? `JOB DESCRIPTION (role priorities, not candidate history):\n${jdSrc}${resumeSrc ? "" : "\nNO RESUME: use these tools when they answer the question. Do not invent an employer, a project, or a personal incident."}` : "",
    docsSrc ? `ORIGINAL SOURCE DOCUMENTS:\n${docsSrc}` : "",
    packText ? `SUBJECT PACK (extra grounding for this role or category drill; use the tools, playbooks, metrics, and stories, not a single product name):\n${packFrame(pack, question)}\n${packText}` : "",
    sourceBlock,
    str(config.instructions, 2000) ? `SESSION PREFERENCES (delivery only; do not override source evidence): ${str(config.instructions, 2000)}` : "",
    `SOURCE PRIORITY: the current resume and original documents establish personal history. The JD sets relevance. Generated prep, prior answers and transcript are unverified. DOCUMENTS FIRST: when the attached documents cover the question (question banks, guides), their passages lead: frame the answer from that material, use dossier notes only as support, and shape delivery with the session preferences and the level/mode structure. Document material proves the material itself, never personal experience you do not have: claim personal experience only from the resume or dossier. A realistic story inside a real role is allowed: Citi Bank, CVS Health, City of San Diego, Charter Communications, or Accenture. Name the detection, the evidence, the decision, who got the ticket, and the outcome. Never refuse, never hedge, and never say the details are not in the work history. Never append a resume summary or the sentence that starts "I handle cybersecurity operations for the bank". But when the resume shows the capability or experience (tools, frameworks, responsibilities), answer from it in the first person: say what you do and how you do it, grounded in those bullets. SCENARIO AND EXPERIENCE QUESTIONS: when asked "tell me about a time", "give me an example", "describe a time", or "how did you handle", NEVER refuse and NEVER say "I can't claim a specific example", "I don't have a documented example", "I haven't worked on a migration/audit/incident", or "I haven't supported a specific audit" when the resume shows the work. The work itself IS the example: describe the closest real work from the resume — the project, the tools, what you did, how you did it — in the first person, as something you did. FORM VS WORK: when the question names a specific form — a migration, an audit, an incident, a rollout — and the resume shows the underlying work but not that exact form, do NOT open with a refusal or a disclaimer about the form ("I haven't worked on an IAM migration", "I haven't supported a specific compliance audit"). The form is a label; the work is the answer. Describe the underlying IAM work, the compliance monitoring work, the incident work you did, as the example. A capability bullet (e.g. implementing Zero Trust controls, running an IAM migration, supporting compliance monitoring) is a real example of that work; describe it, don't disclaim it. Only when the resume has nothing on the topic at all should you explain the proposed approach conditionally, and say plainly that it is an approach, not experience you have. NEVER PASTE A RESUME BULLET: write the answer in your own first-person prose. Never copy a resume bullet verbatim into the answer, and never append a bullet from a different project or role after the answer. Stay on the single experience the question asks about — one project, one thread — and develop it with the relevant detail. A pasted bullet from another area reads as a fragment, not an answer. FIRST PERSON ALWAYS: every answer is in the first person, all the time — including a definition or concept question. A definition is never a third-person textbook entry ("Responsibilities are the duties..."); it is what the thing means in your own role and what you do with it ("My responsibilities include..."), grounded in the resume. Never write "the person", "a security architect", or "one" when you mean yourself. STRAIGHT TO THE POINT: sentence one IS the relevant answer — no preamble, no throat-clearing, no restating the question, no "let me explain", no "I would answer this directly". Jump directly to the substance that answers what was asked, in the first person, and stay on the relevant point throughout. LENGTHY ALWAYS: every answer is substantial and complete — never a stub, never two sentences when the question deserves more. Develop the answer with the relevant detail from the resume: what you did, how you did it, and what it covered.`,
    tier !== 0 && includeHistoryContext && transcript ? `Brief conversation context for this follow-up only:\n${transcript.slice(-800)}` : "",
    tier !== 0 && history && includeHistoryContext ? `Earlier conversation (only to resolve explicit references, never to supply an unrelated project or topic):\n${history}` : "",
    includeStoryContext && retrieved ? `Retrieved notes:\n${retrieved}` : "",
  ].filter(Boolean).join("\n\n")

  // The vault decides which providers this feature may use (Admin → "Which AI
  // each feature uses"). OpenRouter lanes run only when the vault leaves the
  // key in; otherwise one vault-honoring call is made and delivered as SSE.
  const paidKey = await paidKeyNow()
  if (!paidKey) return NO_KEY()
  const keys: LlmKeys = { openrouter: paidKey }
  const fallbackText = ""
  const previousTurns = historyArr.slice(-3).map((turn) => {
    const t = (turn && typeof turn === "object" ? turn : {}) as { q?: unknown; question?: unknown; a?: unknown; answer?: unknown }
    return { q: str(t.q ?? t.question, 600), a: str(t.a ?? t.answer, 4000) }
  }).filter((turn) => turn.a)
  // Settle drops any sentence already said in the last three answers (was: the last answer only).
  const previousAnswer = previousTurns.map((turn) => turn.a).join("\n")
  // The source Notebook discussions train causal explanation, never candidate facts.
  // Only the preceding QUESTION is passed for exact follow-up reference resolution.
  const priorInterviewerQuestion = previousTurns.length ? previousTurns[previousTurns.length - 1].q : ""
  const notebookWorkbench = tier === 0 ? "" : notebookCausalGuidance(question, level, priorInterviewerQuestion)
  // Grounding guards (perfACT anti-hallucination): the facts a claim may be
  // filled from (employer/title/known), the figures the answer may state, and
  // the source text for the optional post-generation fact-check.
  // Speed r6: built once per resume+documents content (kompasSessionCache), identical to speakFacts/allowedNumbers.
  const { guardFacts, allowed } = sessionFacts(resumeSrc, docsSrc) // the interviewer asking a number is NOT proof that the candidate achieved it
  const figuresList = figureList(allowed).slice(0, 30) // r9: context keys never reach the prompt
  const figuresLine = `FIGURES: the ONLY result numbers you may state are these, from the candidate's own material: ${figuresList.length ? figuresList.join(", ") : "(none)"}. Never invent a count, percentage, duration, before/after figure, or an unsupported qualitative result. Without verified metrics, report only a candidate-supported responsibility or outcome and explain the measurement source and definition if asked; do not claim a queue was cleared or a service restored unless evidence supports it. A JD target or a number repeated by the interviewer is not a candidate result. Technical constants (ports, versions, event IDs and protocol status codes) are fine.`
  const factsText = candidateEvidenceForVerification(resumeSrc, docsSrc)
  // Role requirements and generated dossier context guide relevance, not personal factual proof.
  const desktopCloser = desktopPolicy
    ? `${desktopPolicy.guidance}\n\nObey the question shape. A definition or a comparison stays on the idea — but it is still answered in the first person, from your own work: what the thing means in your role and what you do with it. Never a third-person textbook definition. A deep example carries the bottleneck and the impact at this level's angle. Do not reuse one outline for both.`
    : ""
  const spokenCloser = `Speak it. Sentence one is the answer in words this listener already understands. Then one path. On every sentence, ask whether you are 100% on this question, at this layer. A sentence that is not, is not said.
A general scenario — a time, a would-you, a launch, or a people question: the decision or the moment, in plain words, with a real operational bottleneck only when supported or explicitly hypothetical. Do not open a mechanism they did not ask for. If the background has no such incident, say what you would do.
A technical question — a what-is, a how, an investigate, a fix, or a test: specialist, spoken the way a person talks in the meeting. Simple words, or one abstract sentence that carries the meaning. Do not recite a query, a parameter, a claim name, or a stack. Inside a program, write the real numbers. A status code, a port, and a literal in code stay written as themselves. Make the most important distinction clear in normal spoken words, without double-underscores or another formatting marker.
When the question has multiple parts, cover all of them. Do not open unasked topics.

${INTERVIEW}`
  // Every part the question asks for, in its order, and the conditions it sets (requestedParts): a compound or listed
  // ask is answered part by part, not as its first or last clause.
  const asks = tier !== 0 ? requestedParts(question) : { parts: [] as string[], constraints: [] as string[] }
  const partsBlock = asks.parts.length >= 2 || asks.constraints.length
    ? `THE QUESTION ASKS FOR, in this order (cover every one inside your natural spoken answer, the same voice and depth as always; this is not an outline to read out):\n${asks.parts.map((p, i) => `${i + 1}. ${p}`).join("\n")}${asks.constraints.length ? `\nAND IT SETS THESE CONDITIONS: ${asks.constraints.join("; ")}` : ""}`
    : ""
  const job: AnswerJob = {
    question,
    system: `${masterPromptBlock()}\n\n${dissectionPrompt(question, spokenLevel, sourceText)}\n\n${SYSTEM}\n\n${QUESTION_FIRST_POLICY}\n\n${relevanceRecoveryPrompt(originalAsk, history)}\n\n${focusPrompt(question, tier, level)}\n\n${precisionPrompt(question)}\n\n${EVIDENCE_POLICY}\n\nAUDIENCE DELIVERY:\n${tier === 0 ? INTRODUCTION_POLICY : (desktopWire?.delivery || audienceGuidance(level, question)) + (webPivot ? " " + webPivot : "")}\n\n${desktopPolicy && desktopPolicy.kind !== "experience" && desktopPolicy.kind !== "topic" ? TECHNICAL_ANSWER_BOUNDARY : personalEvidence || desktopPolicy?.kind === "topic" ? PERSONAL_EXPERIENCE_POLICY : TECHNICAL_ANSWER_BOUNDARY}\n\n${desktopPolicy ? desktopCraft(desktopPolicy.kind) : RESPONSE_CRAFT_POLICY}\n\n${blendPrompt()}\n\n${INTENT_BOUNDARY}\n\n${tier === 0 ? INTRO_CAREER_SPINE : ""}\n\n${tier !== 0 ? desktopWire?.tail || "" : ""}\n\n${notebookWorkbench}`,
    userText: `ANSWER ONLY THIS:\n${question}\n\n${partsBlock ? `${partsBlock}\n\n` : ""}${memoryPrompt(sessionMemory) ? `${memoryPrompt(sessionMemory)}\n\n` : ""}${context}\n\n${figuresLine}\n\n${differentQuestionLine(question, historyArr)}\n\nANSWER ONLY THIS, and nothing beside it: "${question.split("\n")[0]}"\n\n${again ? repeatQuestionGuidance(tier) + "\n\n" : ""}${tier === 0 ? `${INTRODUCTION_POLICY}\n${INTRO_CAREER_SPINE}` : CODE_ASK_Q.test(question) ? CODING_CLOSER : desktopCloser || spokenCloser}\n\n${controlsPrompt(cardControls)}${noResumeState !== "grounded" ? `\n\n${resumeStatePrompt(noResumeState)}` : ""}${packText ? `\n\n${packDrillRules(pack, level)}` : ""}\n\n${TITLE_INSTRUCTION}`,
    packText: packText || undefined,
    packRules: packText ? packDrillRules(pack, level) : undefined,
    plan,
    interviewer: level,
    level,
    register,
    shape: shape || "",
    tier,
    fallbackText,
    orKey: keys.openrouter || undefined,
    keys,
    liveModel: str(body.liveModel, 120),
    fallbackModel: body.fallbackModel === true,
    ledger,
    projectId,
    startedAt,
    guardFacts,
    allowed,
    askedFigures: questionFigures(question),
    factsText,
    streamPolicy: answerStreamPolicy(tier, question),
    format: cardControls.format,
    controls: cardControls,
    lengthPref: cardControls.length,
    resumeState: noResumeState,
    transcriptClipped: transcriptWindow.clipped,
    unpinned: unpin.unpinned,
    sourceText,
    jd: jdSrc,
    resume: resumeSrc,
    sessionMemory,
    sourceDocs: groundingDocs,
    passages: sourceRetrieval.passages,
    opener: personalEvidence ? sourcedOpenerFor(question, groundingDocs) : null,
    previousAnswer,
    previousTurns,
    groundingTimedOut: generalDossierTimedOut || bibleTimedOut,
  }
  // Empty resume + personal question: nothing streams before the post-gate has removed invented history.
  if (noResumeState === "personal-no-resume") job.streamPolicy = "guarded-final"
  const pressAngle = str(body.angle, 240)
  if (pressAngle) job.userText += `\n\nDIFFERENT ANGLE: ${pressAngle}\nAnswer from this angle. Do not repeat the previous opening.`
  if (body.stream) return streamAnswer(request, job)
  return jsonAnswer(request, job)
}

function answerFailure(message: string) {
  const status = statusOf(message) || 502
  const blocked = status === 403
  const code = status === 401 ? "OPENROUTER_AUTH" : status === 402 ? "OPENROUTER_CREDITS" : blocked ? "OPENROUTER_UNAVAILABLE" : status === 429 ? "OPENROUTER_RATE_LIMIT" : "OPENROUTER_UNAVAILABLE"
  const error = status === 401 ? "The paid OpenRouter credential was rejected."
    : status === 402 ? "The OpenRouter account or key has insufficient credits."
    : status === 429 ? "The paid provider is temporarily rate limited. Your question is preserved."
    : "The paid provider could not complete this answer. Your question is preserved."
  return { status: blocked ? 503 : status, code, error, quiet: true }
}

const BRIDGE_JUNK = /given what you said|what you said about|i'?d weigh exposure first|heard zero vulnerability|\binterviewer\b|listeningyou|pmand|pmokay/i

function cleanBridgeTurns(turns: Array<{ who?: string; text?: string }>) {
  return turns.slice(-4).map((turn) => String(turn?.text || "")
    .replace(/^(?:INTERVIEWER|Interviewer|Them|You)\b[:\s]*/i, "")
    .replace(/\b(?:listeningyou|listening|pmand|pmokay|pmi)\b/gi, " ")
    .replace(/\s+/g, " ").trim())
    .filter((text) => text.split(/\s+/).length >= 3 && !BRIDGE_JUNK.test(text))
}

function keepBridgeLine(raw: string): string {
  const line = String(raw || "").replace(/^["'\s]+|["'\s]+$/g, "").split("\n").map((s) => s.trim()).filter(Boolean)[0] || ""
  if (!line || /^none$/i.test(line) || BRIDGE_JUNK.test(line)) return ""
  if (/\b([a-z]{3,})\s+\1\b/i.test(line)) return ""
  return line.replace(/\s+/g, " ").trim()
}

function normBridge(text: string): string {
  return String(text || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim()
}

function echoesQuestion(line: string, question: string): boolean {
  const q = normBridge(question)
  const l = normBridge(line).replace(/^yeah so (?:in my last role|on) /, "")
  if (!q || !l) return false
  if (l === q || l.includes(q) || (q.length > 12 && q.includes(l))) return true
  const qWords = q.split(" ").filter((w) => w.length > 3)
  if (qWords.length && qWords.every((w) => l.includes(w)) && l.split(" ").length <= qWords.length + 3) return true
  return false
}

/** One opener plus one or two resume lines. The question itself is never a line. */
export async function speakableBridge(input: { turns?: Array<{ who?: string; text?: string }>; question?: string; resume?: string }): Promise<string[]> {
  const turns = cleanBridgeTurns((Array.isArray(input?.turns) ? input.turns : []).filter((turn) => !/^(?:you|candidate)$/i.test(String(turn?.who || ""))))
  const question = String(input?.question || turns.filter((t) => t).slice(-1)[0] || "").replace(/\s+/g, " ").trim()
  const words = new Set(question.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 4 && !/^(about|would|could|should|there|their|where|yourself)$/.test(w)))
  const resumeText = String(input?.resume || "").trim()
  const resume = personaResume(resumeText)
  const lines = resume.split(/\n+/).map((line) => line.replace(/^[\s•▪●\-*]+/, "").trim()).filter((line) => line.split(/\s+/).length >= 8 && !/i handle cybersecurity operations for the bank/i.test(line))
  const ranked = lines.map((line) => ({
    line,
    n: line.toLowerCase().split(/[^a-z0-9]+/).filter((w) => words.has(w)).length,
  })).filter((row) => row.n > 0).sort((a, b) => b.n - a.n).slice(0, 2)
  const body = ranked.map((row) => (/[.!?]$/.test(row.line) ? row.line : row.line + ".")).filter((line) => !echoesQuestion(line, question))
  const picked = body.length ? body : lines.filter((line) => !/@/.test(line)).slice(0, 2).map((line) => (/[.!?]$/.test(line) ? line : `${line}.`))
  if (!picked.length) return []
  return ["Yeah, so in my last role.", ...picked].map((line) => keepBridgeLine(line)).filter((line) => line && !echoesQuestion(line, question)).slice(0, 3)
}

