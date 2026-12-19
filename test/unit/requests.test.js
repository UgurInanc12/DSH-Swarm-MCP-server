import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequests } from '../../src/requests.js'

const grant = { id: 'alice', scopes: ['workers:read', 'workers:control'] }
const approver = { ...grant, scopes: [...grant.scopes, 'approvals:answer'] }
const question = { id: 'x', question: 'Continue?', options: [{ label: 'Yes' }, { label: 'No' }] }
const answers = [{ id: 'x', selected: ['Yes'] }]

function fixture(approvalResponses = false, answerTimeoutMs = 10000, options = {}) {
  const agent = { session: { id: 'session' } }
  const worker = { handle: { agent }, owner: grant.id, summary: { session_id: 'session', worker_id: 'w' } }
  if (options.canAnswerQuestions !== undefined) worker.canAnswerQuestions = options.canAnswerQuestions
  const workers = [worker]
  const events = {}
  const ctx = {
    on(name, callback, options) {
      if (name.endsWith('/request')) assert.equal(options.prepend, true)
      events[name] = callback
    },
    effect(callback) { events.dispose = callback() }
  }
  const invoke = createRequests(ctx, {
    permissions: { approvalResponses, questionAnswers: options.questionAnswers ?? true },
    interaction: { answerTimeoutMs, ...(options.questionGraceMs === undefined ? {} : { questionGraceMs: options.questionGraceMs }) }
  }, { entries: () => workers }, options.checkOwner)
  return {
    agent, worker, workers, events, invoke,
    ask: (q = question, next = async () => undefined, extra = {}) => events['user-questions/request']({ agent, questions: [q], ...extra }, next),
    approve: (signal, next = async () => 'unavailable') => events['approval/request']({ agent, signal, toolName: 'example' }, next),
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

test('MCP win withdraws its composed downstream signal and ignores late native results', async () => {
  const f = fixture()
  const original = new AbortController()
  const req = { agent: f.agent, questions: [question], signal: original.signal }
  const native = Promise.withResolvers(), started = Promise.withResolvers()
  let calls = 0
  const p = f.events['user-questions/request'](req, () => {
    calls++
    started.resolve()
    return native.promise
  })
  assert.notEqual(req.signal, original.signal)
  assert.equal(original.signal.aborted, false)
  await started.promise
  const [row] = f.list()
  assert.equal(row.payload.answerable, true)
  assert.throws(() => f.answer({ request_id: row.request_id, answers }, { ...grant, id: 'bob' }), { code: 'request_not_found' })
  assert.throws(() => f.answer({ request_id: row.request_id, answers: [{ id: 'x', selected: ['Unknown'] }] }), { code: 'invalid_arguments' })
  assert.equal(req.signal.aborted, false)
  assert.equal(f.list().length, 1)
  assert.equal(f.answer({ request_id: row.request_id, answers }).settled_by, 'mcp')
  assert.deepEqual(await p, { answers })
  assert.equal(calls, 1)
  assert.equal(req.signal.aborted, true)
  assert.equal(original.signal.aborted, false)
  assert.deepEqual(f.list(), [])
  let all = f.invoke('dsh_list_requests', { status: ['all'] }, grant).requests
  assert.equal(all[0].payload.answerable, false)
  assert.equal(all[0].payload.settled_by, 'mcp')
  native.resolve({ answers: [{ id: 'x', selected: ['No'] }] })
  await Promise.resolve()
  assert.deepEqual(await p, { answers })
  all = f.invoke('dsh_list_requests', { status: ['all'] }, grant).requests
  assert.equal(all[0].payload.settled_by, 'mcp')

  const late = Promise.withResolvers(), started2 = Promise.withResolvers()
  const p2 = f.ask(question, () => {
    started2.resolve()
    return late.promise
  })
  await started2.promise
  const [{ request_id }] = f.list()
  f.answer({ request_id, answers })
  assert.deepEqual(await p2, { answers })
  late.reject(new Error('late native rejection'))
  await Promise.resolve()
  const settled = f.invoke('dsh_list_requests', { status: ['all'] }, grant).requests.find(r => r.request_id === request_id)
  assert.equal(settled.payload.settled_by, 'mcp')
})

test('owner wins without withdrawing the composed signal', async () => {
  const f = fixture()
  const original = new AbortController()
  const req = { agent: f.agent, questions: [question], signal: original.signal }
  const native = Promise.withResolvers(), started = Promise.withResolvers()
  const p = f.events['user-questions/request'](req, () => {
    started.resolve()
    return native.promise
  })
  await started.promise
  const [{ request_id }] = f.list()
  native.resolve({ answers })
  assert.deepEqual(await p, { answers })
  assert.equal(req.signal.aborted, false)
  assert.equal(original.signal.aborted, false)
  assert.throws(() => f.answer({ request_id, answers }), { code: 'request_conflict' })
})

test('pre-aborted signals forward once with a withdrawn signal and no delay', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(false, 1000, { canAnswerQuestions: true, questionGraceMs: 500 })
  const original = new AbortController()
  original.abort()
  const req = { agent: f.agent, questions: [question], signal: original.signal }
  let calls = 0, seen
  const p = f.events['user-questions/request'](req, async () => {
    calls++
    seen = req.signal
    throw Object.assign(new Error('aborted'), { name: 'AbortError' })
  })
  assert.notEqual(req.signal, original.signal)
  assert.equal(req.signal.aborted, true)
  await assert.rejects(p, { name: 'AbortError' })
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(calls, 1)
  assert.equal(seen.aborted, true)
  t.mock.timers.tick(2000)
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(calls, 1)
  assert.deepEqual(f.list(), [])
})

test('broker expiry withdraws downstream, preserves original, and rejects late answers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(false, 100, { canAnswerQuestions: false })
  const original = new AbortController()
  const req = { agent: f.agent, questions: [question], signal: original.signal }
  const started = Promise.withResolvers()
  let calls = 0
  const p = f.events['user-questions/request'](req, () => {
    calls++
    started.resolve()
    return new Promise(() => {})
  })
  await started.promise
  const [row] = f.list()
  t.mock.timers.tick(100)
  await assert.rejects(p, { code: 'ASK_TIMED_OUT' })
  assert.equal(calls, 1)
  assert.equal(req.signal.aborted, true)
  assert.equal(original.signal.aborted, false)
  assert.deepEqual(f.list(), [])
  assert.throws(() => f.answer({ request_id: row.request_id, answers }), { code: 'request_conflict' })
  const [settled] = f.invoke('dsh_list_requests', { status: ['all'] }, grant).requests
  assert.equal(settled.status, 'expired')
  assert.equal(settled.payload.answerable, false)
})

test('grace delays only UI forwarding; early MCP answer releases once with an aborted signal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(false, 1000, { canAnswerQuestions: true, questionGraceMs: 100 })
  const original = new AbortController()
  const req = { agent: f.agent, questions: [question], signal: original.signal }
  let calls = 0, seen
  const p = f.events['user-questions/request'](req, () => {
    calls++
    seen = req.signal
    return Promise.reject(new Error('aborted'))
  })
  await Promise.resolve()
  assert.equal(calls, 0)
  const [row] = f.list()
  assert.equal(row.payload.answerable, true)
  t.mock.timers.tick(99)
  await Promise.resolve()
  assert.equal(calls, 0)
  f.answer({ request_id: row.request_id, answers })
  assert.deepEqual(await p, { answers })
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(calls, 1)
  assert.equal(seen.aborted, true)
  assert.equal(req.signal.aborted, true)
  assert.equal(original.signal.aborted, false)
  t.mock.timers.tick(2000)
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(calls, 1)
  assert.deepEqual(f.list(), [])
})

test('grace expires into normal UI forwarding, then a late MCP answer withdraws it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(false, 1000, { canAnswerQuestions: true, questionGraceMs: 50 })
  const original = new AbortController()
  const req = { agent: f.agent, questions: [question], signal: original.signal }
  let calls = 0, seen
  const p = f.events['user-questions/request'](req, () => {
    calls++
    seen = req.signal
    return new Promise(() => {})
  })
  await Promise.resolve()
  assert.equal(calls, 0)
  t.mock.timers.tick(49)
  await Promise.resolve()
  assert.equal(calls, 0)
  t.mock.timers.tick(1)
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(calls, 1)
  assert.equal(seen.aborted, false)
  assert.equal(req.signal.aborted, false)
  assert.equal(original.signal.aborted, false)
  const [row] = f.list()
  f.answer({ request_id: row.request_id, answers })
  assert.deepEqual(await p, { answers })
  assert.equal(seen.aborted, true)
  assert.equal(req.signal.aborted, true)
  assert.equal(original.signal.aborted, false)
  t.mock.timers.tick(2000)
  await Promise.resolve()
  assert.equal(calls, 1)
  assert.deepEqual(f.list(), [])
})

test('grace is capped at half the positive broker timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(false, 100, { canAnswerQuestions: true, questionGraceMs: 1000 })
  let calls = 0
  const p = f.ask(question, async () => {
    calls++
    return { answers }
  })
  await Promise.resolve()
  assert.equal(calls, 0)
  t.mock.timers.tick(49)
  await Promise.resolve()
  assert.equal(calls, 0)
  t.mock.timers.tick(1)
  await Promise.resolve()
  assert.equal(calls, 1)
  assert.deepEqual(await p, { answers })

  const noTimeout = fixture(false, 0, { canAnswerQuestions: true, questionGraceMs: 1000 })
  let immediateCalls = 0
  const immediate = noTimeout.ask(question, async () => {
    immediateCalls++
    return { answers }
  })
  await Promise.resolve()
  assert.equal(immediateCalls, 1)
  assert.deepEqual(await immediate, { answers })
})

test('grace requires verified canAnswerQuestions eligibility', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const capability of [undefined, false, 'true']) {
    const f = fixture(false, 1000, { questionGraceMs: 1000, ...(capability === undefined ? {} : { canAnswerQuestions: capability }) })
    let calls = 0
    const p = f.ask(question, async () => {
      calls++
      return { answers }
    })
    await Promise.resolve()
    assert.equal(calls, 1)
    assert.deepEqual(await p, { answers })
  }
})

test('non-ordinary requests keep their original signal and forward immediately', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(false, 1000, { canAnswerQuestions: true, questionGraceMs: 500 })
  const cases = [
    ['plan review', { ...question, intent: { kind: 'plan-review', approve: 'Yes' } }, {}],
    ['approval intent', { ...question, intent: { kind: 'approval', approve: 'Yes', reject: 'No' } }, {}],
    ['unknown intent', { ...question, intent: { kind: 'future-owner-review' } }, {}],
    ['timed wait', question, { wait: { callId: 'call', timed: true } }],
    ['continued wait', question, { wait: { callId: 'call' } }],
    ['deadline timeout', question, { timeout: { id: 'deadline' } }]
  ]
  const promises = []
  for (const [name, q, extra] of cases) {
    const original = new AbortController()
    const req = { agent: f.agent, questions: [q], signal: original.signal, ...extra }
    let calls = 0
    const p = f.events['user-questions/request'](req, () => {
      calls++
      return new Promise(() => {})
    })
    promises.push(p.catch(error => error))
    await Promise.resolve()
    assert.equal(calls, 1, name)
    assert.equal(req.signal, original.signal, name)
    assert.equal(original.signal.aborted, false, name)
  }
  f.dispose()
  for (const error of await Promise.all(promises)) assert.equal(error.code, 'ASK_ABORTED')

  const disabled = fixture(false, 1000, { questionAnswers: false, canAnswerQuestions: true, questionGraceMs: 500 })
  const original = new AbortController()
  const req = { agent: disabled.agent, questions: [question], signal: original.signal }
  let calls = 0
  const p = disabled.events['user-questions/request'](req, () => {
    calls++
    return new Promise(() => {})
  })
  await Promise.resolve()
  assert.equal(calls, 1)
  assert.equal(req.signal, original.signal)
  assert.equal(disabled.list()[0].payload.answerable, false)
  const rejected = assert.rejects(p, { code: 'ASK_ABORTED' })
  disabled.dispose()
  await rejected

  const large = fixture(false, 1000, { canAnswerQuestions: true, questionGraceMs: 500 })
  const largeOriginal = new AbortController()
  const many = Array.from({ length: 65 }, (_, i) => ({ ...question, id: `x${i}` }))
  const largeReq = { agent: large.agent, questions: many, signal: largeOriginal.signal }
  let largeCalls = 0
  const largePending = large.events['user-questions/request'](largeReq, () => {
    largeCalls++
    return new Promise(() => {})
  })
  await Promise.resolve()
  assert.equal(largeCalls, 1)
  assert.equal(largeReq.signal, largeOriginal.signal)
  const largeRejected = assert.rejects(largePending, { code: 'ASK_ABORTED' })
  large.dispose()
  await largeRejected

  const approvals = fixture(true, 1000, { canAnswerQuestions: true, questionGraceMs: 500 })
  const approvalOriginal = new AbortController()
  const approvalReq = { agent: approvals.agent, signal: approvalOriginal.signal, toolName: 'example' }
  let approvalCalls = 0
  const approvalPending = approvals.events['approval/request'](approvalReq, () => {
    approvalCalls++
    return new Promise(() => {})
  })
  await Promise.resolve()
  assert.equal(approvalCalls, 1)
  assert.equal(approvalReq.signal, approvalOriginal.signal)
  approvals.dispose()
  assert.equal(await approvalPending, 'cancelled')
})

test('identical questions on different workers isolate signals and grace timers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(false, 1000, { canAnswerQuestions: true, questionGraceMs: 50 })
  const agent2 = { session: { id: 'session-2' } }
  const worker2 = { canAnswerQuestions: true, handle: { agent: agent2 }, owner: grant.id, summary: { session_id: 'session-2', worker_id: 'w2' } }
  f.workers.push(worker2)
  const c1 = new AbortController(), c2 = new AbortController()
  const req1 = { agent: f.agent, questions: [question], signal: c1.signal }
  const req2 = { agent: agent2, questions: [question], signal: c2.signal }
  let calls1 = 0, calls2 = 0, seen1, seen2
  const p1 = f.events['user-questions/request'](req1, () => {
    calls1++
    seen1 = req1.signal
    return new Promise(() => {})
  })
  const p2 = f.events['user-questions/request'](req2, () => {
    calls2++
    seen2 = req2.signal
    return new Promise(() => {})
  })
  await Promise.resolve()
  assert.equal(calls1, 0)
  assert.equal(calls2, 0)
  const rows = f.list()
  assert.equal(rows.length, 2)
  assert.notEqual(rows[0].request_id, rows[1].request_id)
  assert.equal(rows[0].payload.questions[0].question, rows[1].payload.questions[0].question)
  const row1 = rows.find(r => r.worker_id === 'w'), row2 = rows.find(r => r.worker_id === 'w2')
  f.answer({ request_id: row1.request_id, answers })
  assert.deepEqual(await p1, { answers })
  await Promise.resolve()
  assert.equal(calls1, 1)
  assert.equal(calls2, 0)
  assert.equal(seen1.aborted, true)
  assert.equal(req1.signal.aborted, true)
  assert.equal(req2.signal.aborted, false)
  assert.equal(c1.signal.aborted, false)
  assert.equal(c2.signal.aborted, false)
  assert.deepEqual(f.list().map(r => r.request_id), [row2.request_id])
  t.mock.timers.tick(50)
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(calls1, 1)
  assert.equal(calls2, 1)
  assert.equal(seen2.aborted, false)
  assert.equal(req2.signal.aborted, false)
  f.answer({ request_id: row2.request_id, answers })
  assert.deepEqual(await p2, { answers })
  assert.equal(seen2.aborted, true)
  assert.equal(req2.signal.aborted, true)
  assert.equal(c2.signal.aborted, false)
  assert.deepEqual(f.list(), [])
})

test('worker disposal and broker unload withdraw only managed downstream signals', async () => {
  const f = fixture()
  const original = new AbortController()
  const req = { agent: f.agent, questions: [question], signal: original.signal }
  let calls = 0, seen
  const p = f.events['user-questions/request'](req, () => {
    calls++
    seen = req.signal
    return new Promise(() => {})
  })
  await Promise.resolve()
  assert.equal(calls, 1)
  const disposed = assert.rejects(p, { code: 'ASK_ABORTED' })
  f.events['agent/disposed']({ agent: f.agent })
  await disposed
  assert.equal(seen.aborted, true)
  assert.equal(req.signal.aborted, true)
  assert.equal(original.signal.aborted, false)

  const original2 = new AbortController()
  const req2 = { agent: f.agent, questions: [question], signal: original2.signal }
  let calls2 = 0, seen2
  const p2 = f.events['user-questions/request'](req2, () => {
    calls2++
    seen2 = req2.signal
    return new Promise(() => {})
  })
  await Promise.resolve()
  assert.equal(calls2, 1)
  const unloaded = assert.rejects(p2, { code: 'ASK_ABORTED' })
  f.dispose()
  await unloaded
  assert.equal(seen2.aborted, true)
  assert.equal(req2.signal.aborted, true)
  assert.equal(original2.signal.aborted, false)
})

test('expired or unavailable owner grant releases the UI immediately', async () => {
  for (const checkOwner of [async () => false, async () => { throw Error('unavailable') }]) {
    const f = fixture(false, 600000, { canAnswerQuestions: true, questionGraceMs: 15000, checkOwner })
    let calls = 0
    const asked = f.ask(question, async () => { calls++; return { answers } })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(calls, 1)
    assert.deepEqual(await asked, { answers })
    assert.deepEqual(f.list(), [])
  }
})
