import { randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { fail, now } from './worker-native.js'

function validAnswers(questions, answers) {
  if (!Array.isArray(answers) || answers.length !== questions.length || Buffer.byteLength(JSON.stringify(answers)) > 65536) return false
  return questions.every(q => {
    const a = answers.find(item => item?.id === q.id)
    if (!Array.isArray(a?.selected) || new Set(a.selected).size !== a.selected.length ||
        a.selected.some(label => !q.options?.some(o => o.label === label))) return false
    if (a.custom !== undefined && (typeof a.custom !== 'string' || !a.custom.trim() || a.custom.length > 4000)) return false
    const count = a.selected.length + Number(!!a.custom)
    return q.intent?.kind === 'plan-review' ? count === 1 : q.multi_select || count <= 1
  })
}

export function createRequests(ctx, config, workers, checkOwner) {
  const pending = new Map(), settled = new Map()
  const enabled = kind => kind === 'approval'
    ? config.permissions.approvalResponses === true : config.permissions.questionAnswers === true
  const allowed = (kind, grant) => grant.scopes.includes('workers:control') &&
    (kind !== 'approval' || grant.scopes.includes('approvals:answer'))

  function observe(nativeApproval, req, next) {
    const worker = req.agent && workers.entries().find(w => w.handle?.agent === req.agent &&
      w.summary.session_id === req.agent.session.id)
    if (!worker) return next()
    const questions = req.questions?.map(({ multiSelect, ...item }) => ({ ...item, multi_select: !!multiSelect }))
    const permission = questions?.find(q => q.intent?.kind === 'approval')
    const kind = nativeApproval || permission ? 'approval' : 'question'
    const presentation = nativeApproval ? 'approval' : permission ? 'permission-question' :
      questions.some(q => q.intent?.kind === 'plan-review') ? 'plan-review' : 'question'
    const request_id = 'req_' + randomBytes(8).toString('hex')
    const { worker_id, session_id } = worker.summary
    const payload = {
      presentation, source: nativeApproval ? 'approval_request' : permission ? 'intent_question' : 'question_request',
      questions, reason_text: req.reason, timed: !!(req.wait?.timed || req.timeout), settled_by: null, settled_at: null
    }
    const large = questions?.length > 64 || Buffer.byteLength(JSON.stringify(payload)) > 65536
    const parked = enabled(kind) && !large && (!permission || questions.length === 1)
    const timeout = parked && !req.timeout && !req.wait?.timed ? config.interaction.answerTimeoutMs : 0
    const ordinary = parked && kind === 'question' && presentation === 'question' &&
      !req.wait && !req.timeout && questions.length > 0 && questions.every(q => !q.intent)
    const originalSignal = req.signal
    const downstream = ordinary ? new AbortController() : null
    if (downstream) req.signal = originalSignal ? AbortSignal.any([originalSignal, downstream.signal]) : downstream.signal
    const row = {
      request_id, kind, worker_id, session_id, tool_call_id: req.callId ?? req.wait?.callId ?? null,
      tool_name: req.toolName ?? null, created_at: now(), status: 'pending',
      expires_at: timeout ? new Date(Date.now() + timeout).toISOString() : null,
      payload: large ? { presentation, truncated: true, reason: 'too_large' }
        : { ...payload, reason: parked ? null : 'answering_disabled' }
    }
    const waiter = Promise.withResolvers()
    let timer, graceTimer, forwarded = false
    function forward() {
      if (forwarded) return
      forwarded = true
      // Always forward exactly once, even when the MCP answer wins first.
      Promise.resolve().then(() => next()).then(value => {
        const valid = nativeApproval ? ['allowed-once', 'rejected'].includes(value) : validAnswers(questions, value?.answers)
        if (valid || !parked) {
          const denied = value === 'rejected' || permission && [permission.intent.reject, permission.intent.remember?.reject].filter(Boolean).includes(value?.answers?.[0]?.selected?.[0])
          finish(!valid ? 'cancelled' : denied ? 'declined' : 'answered', 'native_ui', value)
        }
      }, error => {
        // A missing native answerer must not prevent a parked MCP answer.
        if (!parked) finish('cancelled', 'native_ui', undefined, error)
      })
    }
    function finish(status, by, value, error) {
      if (!pending.delete(request_id)) return
      clearTimeout(timer)
      clearTimeout(graceTimer)
      const delayed = graceTimer !== undefined
      graceTimer = undefined
      originalSignal?.removeEventListener('abort', abort)
      row.status = status
      Object.assign(row.payload, { settled_by: by, settled_at: now() })
      if (kind === 'approval') row.payload.outcome = nativeApproval ? value :
        status === 'answered' ? 'allowed-once' : status === 'declined' ? 'rejected' : 'cancelled'
      else if (!large && value?.answers) row.payload.answers = value.answers
      worker.pending_requests = worker.pending_requests.filter(r => r.request_id !== request_id)
      settled.set(request_id, { row, owner: worker.owner })
      if (settled.size > 200) settled.delete(settled.keys().next().value)
      if (downstream && by !== 'native_ui') downstream.abort()
      if (delayed) forward()
      if (error) waiter.reject(error)
      else waiter.resolve(value)
    }
    function cancel(expired) {
      const error = expired ? { code: 'ASK_TIMED_OUT', message: 'Question timed out' }
        : req.signal?.reason ?? { code: 'ASK_ABORTED', message: 'Question cancelled' }
      finish(expired ? 'expired' : 'cancelled', expired ? 'timeout' : 'cancel',
        expired ? 'unavailable' : 'cancelled', nativeApproval ? null : error)
    }
    function abort() { cancel(false) }
    pending.set(request_id, { row, owner: worker.owner, parked, finish, abort, agent: req.agent })
    worker.pending_requests ??= []
    worker.pending_requests.push(row)
    originalSignal?.addEventListener('abort', abort, { once: true })
    if (timeout) timer = setTimeout(() => cancel(true), timeout)
    const grace = ordinary && worker.canAnswerQuestions === true && timeout > 0
      ? Math.min(Math.max(0, config.interaction.questionGraceMs ?? 0), Math.floor(timeout / 2)) : 0
    // A grant can expire or be revoked after spawn. Never delay a human fallback on a failed lookup.
    if (grace > 0 && checkOwner) {
      const release = () => {
        clearTimeout(graceTimer)
        graceTimer = undefined
        forward()
      }
      Promise.resolve().then(() => checkOwner(worker.owner)).then(ok => {
        if (!ok) release()
      }, release)
    }
    if (grace > 0) graceTimer = setTimeout(() => {
      graceTimer = undefined
      forward()
    }, grace)
    if (originalSignal?.aborted) abort()
    if (!forwarded && graceTimer === undefined) forward()
    return waiter.promise
  }

  ctx.on('user-questions/request', (req, next) => observe(false, req, next), { prepend: true })
  ctx.on('approval/request', (req, next) => observe(true, req, next), { prepend: true })
  ctx.on('agent/disposed', ({ agent }) => {
    for (const entry of pending.values()) if (entry.agent === agent) entry.abort()
  })
  ctx.effect(() => () => {
    for (const entry of pending.values()) entry.abort()
    settled.clear()
  })

  return (name, args, grant) => {
    const owns = e => e && (e.owner === grant.id || grant.scopes.includes('workers:admin'))
    if (name === 'dsh_list_requests') {
      if (!grant.scopes.includes('workers:read')) fail('forbidden')
      const status = args.status ?? ['pending']
      const items = [...pending.values(), ...settled.values()].filter(e => owns(e) &&
        (!args.worker_id || e.row.worker_id === args.worker_id) && (!args.session_id || e.row.session_id === args.session_id) &&
        (!args.kind || e.row.kind === args.kind) && (status.includes('all') || status.includes(e.row.status)))
      const start = Number(args.cursor ?? 0)
      if (!Number.isSafeInteger(start) || start < 0) fail('invalid_arguments')
      const end = start + (args.limit ?? 50)
      const requests = items.slice(start, end).map(({ row, parked }) => ({
        ...row, payload: { ...row.payload, answerable: row.status === 'pending' && !!parked && enabled(row.kind) && allowed(row.kind, grant) }
      }))
      return { requests, count: requests.length, truncated: end < items.length,
        next_cursor: end < items.length ? String(end) : null, server_time: now() }
    }
    if (name !== 'dsh_answer_request') fail('invalid_arguments')
    const { request_id, answers, decision, idempotency_key } = args
    const entry = pending.get(request_id) ?? settled.get(request_id)
    if (!owns(entry)) fail('request_not_found')
    const { row } = entry
    const { kind, payload } = row
    if (!allowed(kind, grant)) fail('forbidden')
    if (idempotency_key) {
      for (const done of settled.values()) {
        if (done.grant === grant.id && done.args?.idempotency_key === idempotency_key) {
          if (!isDeepStrictEqual(args, done.args)) fail('idempotency_conflict')
          return done.receipt
        }
      }
    }
    if (row.status !== 'pending') throw Object.assign(new Error('request_conflict'), { code: 'request_conflict',
      details: { current_status: row.status, settled_by: payload.settled_by } })
    if (!entry.parked || !enabled(kind)) fail('request_not_answerable')
    let value
    if (kind === 'approval') {
      if (answers !== undefined || !['allow', 'deny'].includes(decision)) fail('invalid_arguments')
      value = decision === 'allow' ? 'allowed-once' : 'rejected'
      if (payload.questions) {
        const [q] = payload.questions
        const label = decision === 'allow' ? q.intent.approve : q.intent.reject
        if (!q.options?.some(o => o.label === label) || !label ||
            Object.values(q.intent.remember ?? {}).includes(label)) fail('request_not_answerable')
        value = { answers: [{ id: q.id, selected: [label] }] }
      }
    } else {
      if (decision !== undefined || !validAnswers(payload.questions, answers)) fail('invalid_arguments')
      value = { answers }
    }
    entry.finish(decision === 'deny' ? 'declined' : 'answered', 'mcp', value)
    const receipt = { request_id, kind, status: row.status, settled_by: 'mcp', settled_at: payload.settled_at,
      ...(answers ? { answers } : { outcome: payload.outcome }) }
    if (idempotency_key) Object.assign(settled.get(request_id), { receipt, args, grant: grant.id })
    return receipt
  }
}
