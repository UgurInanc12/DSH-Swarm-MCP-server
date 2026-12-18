import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequests } from '../../src/requests.js'

const grant = { id: 'alice', scopes: ['workers:read', 'workers:control'] }
const approver = { ...grant, scopes: [...grant.scopes, 'approvals:answer'] }
const question = { id: 'x', question: 'Continue?', options: [{ label: 'Yes' }, { label: 'No' }] }
const answers = [{ id: 'x', selected: ['Yes'] }]

function fixture(approvalResponses = false, answerTimeoutMs = 10000) {
  const agent = { session: { id: 'session' } }
  const worker = { handle: { agent }, owner: grant.id, summary: { session_id: 'session', worker_id: 'w' } }
  const events = {}
  const ctx = {
    on(name, callback, options) {
      if (name.endsWith('/request')) assert.equal(options.prepend, true)
      events[name] = callback
    },
    effect(callback) { events.dispose = callback() }
  }
  const invoke = createRequests(ctx, { permissions: { approvalResponses, questionAnswers: true },
    interaction: { answerTimeoutMs } }, { entries: () => [worker] })
  return {
    ask: (q = question, next = async () => undefined) => events['user-questions/request']({ agent, questions: [q] }, next),
    approve: signal => events['approval/request']({ agent, signal, toolName: 'example' }, async () => 'unavailable'),
    list: (g = grant) => invoke('dsh_list_requests', {}, g).requests,
    answer: (args, g = grant) => invoke('dsh_answer_request', args, g),
    dispose: events.dispose
  }
}

test('live question ownership, invalid option, idempotency and late answer', async () => {
  const f = fixture()
  let calls = 0
  const p = f.ask(question, async () => { calls++; throw Error('no provider') })
  const [{ request_id }] = f.list()
  const other = { ...grant, id: 'bob' }
  assert.deepEqual(f.list(other), [])
  assert.throws(() => f.answer({ request_id, answers }, other), { code: 'request_not_found' })
  assert.throws(() => f.answer({ request_id, answers: [{ id: 'x', selected: ['Unknown'] }] }), { code: 'invalid_arguments' })
  const input = { request_id, answers, idempotency_key: 'a' }
  assert.deepEqual(f.answer(input), f.answer(input))
  assert.deepEqual(await p, { answers })
  assert.equal(calls, 1)
  assert.throws(() => f.answer({ request_id, answers }), { code: 'request_conflict' })
})

test('approval is gated, never persists, and supports cancellation', async () => {
  const disabled = fixture()
  const blocked = disabled.approve()
  assert.equal(disabled.list(approver)[0].payload.answerable, false)
  assert.equal(await blocked, 'unavailable')
  const f = fixture(true)
  const p = f.approve()
  const [{ request_id }] = f.list()
  assert.throws(() => f.answer({ request_id, decision: 'allow' }), { code: 'forbidden' })
  assert.throws(() => f.answer({ request_id, decision: 'always' }, approver), { code: 'invalid_arguments' })
  f.answer({ request_id, decision: 'allow' }, approver)
  assert.equal(await p, 'allowed-once')
  const controller = new AbortController()
  const cancelled = f.approve(controller.signal)
  controller.abort()
  assert.equal(await cancelled, 'cancelled')
})

test('permission-intent questions never admit selected labels over MCP', async () => {
  const f = fixture(true)
  const p = f.ask({ ...question, intent: { kind: 'approval', approve: 'Yes', reject: 'No', remember: { approve: 'Always' } } })
  const [{ request_id }] = f.list()
  assert.throws(() => f.answer({ request_id, answers }, approver), { code: 'invalid_arguments' })
  f.answer({ request_id, decision: 'deny' }, approver)
  assert.deepEqual(await p, { answers: [{ id: 'x', selected: ['No'] }] })
})

test('native UI wins once, timeout fails closed, unload cancels', async () => {
  const f = fixture(true, 5)
  const p = f.ask(question, async () => ({ answers }))
  const [{ request_id }] = f.list()
  assert.deepEqual(await p, { answers })
  assert.throws(() => f.answer({ request_id, answers }), { code: 'request_conflict' })
  assert.equal(await f.approve(), 'unavailable')
  const pending = f.ask()
  f.dispose()
  await assert.rejects(pending, { code: 'ASK_ABORTED' })
})
