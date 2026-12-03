// Stage filter for /api/gmail/threads (?stage=...): the server used to ignore
// the parameter and return the same unfiltered list.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeStageParam, filterMailsByStage } from '../../src/lib/mail-stage-filter.ts'

const mails = [
  { id: 'a', stage: 'rtr' },
  { id: 'b', stage: 'rate' },
  { id: 'c', stage: 'invite' },
  { id: 'd', stage: 'rtr' },
  { id: 'e', stage: 'pending' },
]

test('stage=rtr returns only the RTR rows', () => {
  assert.deepEqual(filterMailsByStage(mails, 'rtr').map(m => m.id), ['a', 'd'])
})

test('stage=rate returns only the rate rows', () => {
  assert.deepEqual(filterMailsByStage(mails, 'rate').map(m => m.id), ['b'])
})

test('stage=interview is the friendlier spelling of invite', () => {
  assert.equal(normalizeStageParam('interview'), 'invite')
  assert.deepEqual(filterMailsByStage(mails, 'interview').map(m => m.id), ['c'])
  assert.deepEqual(filterMailsByStage(mails, 'invite').map(m => m.id), ['c'])
})

test('no stage returns the list untouched', () => {
  assert.equal(filterMailsByStage(mails, null), mails)
  assert.equal(filterMailsByStage(mails, ''), mails)
  assert.deepEqual(filterMailsByStage(mails, undefined).map(m => m.id), ['a', 'b', 'c', 'd', 'e'])
})

test('an unknown stage matches nothing, it does not return everything', () => {
  assert.deepEqual(filterMailsByStage(mails, 'bogus'), [])
})

test('stage matching is case-insensitive and trims', () => {
  assert.equal(normalizeStageParam('  RTR '), 'rtr')
  assert.deepEqual(filterMailsByStage(mails, ' RTR ').map(m => m.id), ['a', 'd'])
})
