import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import { coverLevelBand, usesHoustonPersona, wordCount } from "../../src/lib/kompasLevelPersonality.ts"
import { spokenPackSentence } from "../../src/lib/kompasLevelContract.ts"
import { HOUSTON_RESUME } from "../../src/lib/kompasHonestyGate.ts"

const root = new URL("../../", import.meta.url)
const fixture = JSON.parse(readFileSync(new URL("scripts/fixtures/kompas-s10-replay.json", root), "utf8"))
const liveSrc = readFileSync(new URL("public/kompas/live-session.js", root), "utf8")
const live = vm.createContext({ globalThis: {} })
vm.runInContext(liveSrc, live)
const Gate = live.globalThis.KompasLiveSession

const FOREIGN = /servicenow|citi bank|cvs health|san diego|charter communications|accenture|jayeshwar44|saint louis|story:|probe habit:/i

test("an empty Architect answer on the Houston resume fills 1000 to 1400 words", () => {
  const text = coverLevelBand("architect", fixture.architectQuestion, "", HOUSTON_RESUME)
  const words = wordCount(text)
  assert.ok(words >= 1000 && words <= 1400, String(words))
  assert.doesNotMatch(text, FOREIGN)
  assert.match(text, /FortiGate|Fortinet/)
})

test("Director and Engineer samples stay in band and on the Houston resume", () => {
  const director = coverLevelBand("director", fixture.directorQuestion, "", HOUSTON_RESUME)
  const engineer = coverLevelBand("engineer", fixture.engineerQuestion, "", HOUSTON_RESUME)
  assert.ok(wordCount(director) >= 400 && wordCount(director) <= 600, String(wordCount(director)))
  assert.ok(wordCount(engineer) >= 700 && wordCount(engineer) <= 800, String(wordCount(engineer)))
  assert.doesNotMatch(director + engineer, FOREIGN)
})

test("typed Story and Probe habit labels are not spoken", () => {
  const spoken = spokenPackSentence(fixture.labeled)
  assert.doesNotMatch(spoken, /^(?:story|probe habit)\s*:/i)
  const covered = coverLevelBand("engineer", fixture.engineerQuestion, fixture.labeled, HOUSTON_RESUME)
  assert.doesNotMatch(covered, /story:|probe habit:|servicenow|citi bank/i)
})

test("Sentinel and escalate open a card with an answer", () => {
  for (const row of fixture.cards) {
    const decision = Gate.shouldFire({ text: row.text, finalLine: true, pauseMs: Gate.FIRE_PAUSE_MS })
    assert.equal(decision.fire, true, row.text + " " + decision.reason)
    const replay = Gate.replayLive([{ text: row.text, speaker: "interviewer", end_s: 10 }])
    assert.equal(replay.cards.length, 1, row.text)
    assert.ok(String(replay.cards[0].answer || "").split(/\s+/).length >= 8, row.text)
    assert.doesNotMatch(replay.cards[0].answer, /servicenow|citi bank/i)
    assert.equal(Gate.onTopic(replay.cards[0].question, replay.cards[0].answer), true, row.text)
  }
})

test("the Fortinet file stays the default and a Citi role resume is left on its drill", () => {
  assert.match(HOUSTON_RESUME, /fortinet|fortigate/i)
  assert.equal(usesHoustonPersona(""), true)
  assert.equal(usesHoustonPersona(HOUSTON_RESUME), true)
  assert.equal(usesHoustonPersona("jayeshwar44@gmail.com Saint Louis"), true)
  assert.equal(usesHoustonPersona("Senior Cybersecurity Engineer at Citi Bank. ServiceNow."), false)
})
