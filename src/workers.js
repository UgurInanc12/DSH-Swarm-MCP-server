import { setTimeout as sleep } from 'node:timers/promises'
import { admitImages, encodedImages } from './images.js'
import { baseline } from './files.js'
import { registry } from './worker-state.js'
import { catalog, createProject, fail, id, modelSelection, mount, nativeModel, now, project, resolveDirectory, verify } from './worker-native.js'

// Match the installed dsh-llm createUserMessage contract.
function userMessage(text, images = []) {
  const block = Object.freeze({type:'text',text:'[DSH Swarm worker] '+text})
  return Object.freeze({id:id(''),role:'user',source:Object.freeze({kind:'user'}),content:Object.freeze([block, ...images])})
}

const ref = ({ worker_id, session_id }) => ({ worker_id, session_id })
const busy = s => ['queued', 'running', 'cancelling'].includes(s)
const owns = (w, g) => w.owner === g.id || g.scopes.includes('workers:admin')
const messageText = e => (e.data.message ?? e.data).content?.filter?.(b => b.type === 'text').map(b => b.text).join('\n') ?? ''

function paginate(key, rows, a) {
  const offset = Number(a.cursor ?? 0)
  if (!Number.isSafeInteger(offset) || offset < 0) fail('invalid_arguments')
  const end = offset + (a.limit ?? 50)
  return { [key]: rows.slice(offset, end), total: rows.length, next_cursor: rows.length > end ? String(end) : null }
}

function usage(events) {
  const u = { input_tokens_uncached: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0,
    total_tokens: 0, cost: null, cost_known: false }
  for (const e of events) {
    if (!['assistant/message', 'assistant/attempt'].includes(e.type)) continue
    const sample = e.data.usage ?? e.data.stream?.findLast?.(b => b.type === 'usage')?.usage
    if (!sample) continue
    u.input_tokens_uncached += sample.inputTokens ?? 0
    u.output_tokens += sample.outputTokens ?? 0
    u.cache_read_tokens += sample.cacheReadTokens ?? 0
    u.cache_write_tokens += sample.cacheWriteTokens ?? 0
    u.total_tokens += sample.totalTokens ?? ((sample.inputTokens ?? 0) + (sample.outputTokens ?? 0) +
      (sample.cacheReadTokens ?? 0) + (sample.cacheWriteTokens ?? 0))
  }
  return u
}

function history(w, events, a) {
  const rows = events.filter(e => (a.after_seq == null || e.seq > a.after_seq) &&
    (a.before_seq == null || e.seq < a.before_seq) &&
    ['user/message', 'assistant/message', 'tool/result', 'tool/call'].includes(e.type) &&
    (!a.include || a.include.includes(({ 'tool/result': 'tool_results', 'tool/call': 'tool_calls' })[e.type] ?? 'messages')))
  if (a.order === 'desc') rows.reverse()
  const limit = a.max_chars ?? 30000
  let total_chars = 0, truncated = false
  const page = []
  for (const e of rows.slice(0, a.limit ?? 50)) {
    const raw = messageText(e)
    const text = raw.slice(0, limit - total_chars)
    total_chars += text.length
    truncated ||= text.length < raw.length
    page.push({ seq: e.seq, type: e.type, role: e.type.split('/')[0], text, truncated: text.length < raw.length,
      tool: e.type.startsWith('tool/') ? { name: e.data.name, call_id: e.data.id, is_error: e.data.isError } : undefined })
    if (total_chars >= limit) break
  }
  return { session_id: w.summary.session_id, events: page, total_chars, truncated, has_more: page.length < rows.length }
}

export function validateDag(tasks) {
  const graph = new Map(tasks.map(t => [t.id, t.depends_on ?? []]))
  if (!tasks.length || tasks.length > 50 || graph.size !== tasks.length) fail('invalid_arguments')
  const done = new Set(), path = new Set()
  function visit(key) {
    if (done.has(key)) return
    if (!graph.has(key) || path.has(key)) fail('invalid_arguments')
    path.add(key)
    graph.get(key).forEach(visit)
    path.delete(key)
    done.add(key)
  }
  tasks.forEach(t => visit(t.id))
}

export function createWorkers(ctx, config) {
  const workers = new Map(), batches = new Map()
  const save = registry(ctx.profileContext.home, workers)
  const pending = [], active = new Set()
  let disposed = false
  const all = () => [...workers.values()]
  const capacity = () => config.maxConcurrentWorkers ?? 5
  const lookup = (a, g) => {
    const w = a.worker_id ? workers.get(a.worker_id) : all().find(x => x.summary.session_id === a.session_id)
    if (!w || !owns(w, g) || (a.session_id && w.summary.session_id !== a.session_id)) fail('worker_not_found')
    return w
  }
  async function eventsOf(w) {
    if (w.handle) return w.handle.agent.session.readEvents(w.handle.agent.session.inheritedEventCount ?? 0)
    if (!w.ready) return []
    const snapshot = await ctx.sessionQuery.readSession(w.summary.session_id)
    return snapshot.events.slice(snapshot.inheritedEventCount)
  }
  async function wait(a, condition) {
    const start = Date.now()
    const deadline = start + Math.min(a.timeout_ms ?? config.wait?.defaultMs ?? 20000, config.wait?.maxMs ?? 25000, 60000)
    while (!disposed && !condition() && Date.now() < deadline) await sleep(Math.min(50, deadline - Date.now()))
    return { timed_out: !condition(), waited_ms: Date.now() - start }
  }
  function pump() {
    while (!disposed && active.size < capacity()) {
      const index = pending.findIndex(job => !active.has(job.w) && (!job.batch || job.batch.active < job.batch.limit))
      if (index < 0) return
      const [job] = pending.splice(index, 1)
      active.add(job.w)
      if (job.batch) job.batch.active++
      job.w.execution = execute(job).finally(() => {
        if (job.batch) job.batch.active--
        active.delete(job.w)
        pump()
      })
    }
  }
  async function execute({ w, run, message }) {
    const { summary, handle } = w
    w.current = run
    summary.status = run.status = 'running'
    run.started_at = now()
    try {
      await verify(ctx, w)
      const before = await eventsOf(w)
      if (disposed || w.cancelled) { run.status = 'cancelled'; return }
      handle.agent.followup(message)
      await handle.agent.whenIdle()
      const events = (await eventsOf(w)).slice(before.length)
      const reason = events.findLast(e => e.type === 'turn/end')?.data.reason?.kind
      run.status = reason === 'aborted' && w.cancelled ? 'cancelled' : reason ?? 'interrupted'
      const output = events.findLast(e => e.type === 'assistant/message')
      run.output_seq = output?.seq
      run.final_text = output && messageText(output)
      run.usage = usage(events)
    } catch (error) {
      run.status = 'error'
      run.error = { code: 'worker_run_failed', message: 'Worker turn failed' }
    } finally {
      run.ended_at = now()
      summary.updated_at = run.ended_at
      summary.status = pending.some(j => j.w === w) ? 'queued' : run.status === 'error' ? 'error' : 'idle'
      w.cancelled = false
      w.current = null
      try { save() } catch (error) {
        summary.last_error = { code: 'state_write_failed', message: 'Worker metadata could not be saved' }
      }
    }
  }
  function enqueue(w, text, batch, images) {
    if (disposed || !w.handle || w.closing || w.summary.status === 'cancelling') fail('worker_closed')
    const run = { ...ref(w.summary), request_id: id('mcp_'), run_id: id('r_'), status: 'queued' }
    w.runs.push(run)
    try { save() } catch (error) {
      w.runs.pop()
      throw error
    }
    if (!w.current) w.summary.status = 'queued'
    pending.push({ w, run, batch, message: userMessage(text, images) })
    pump()
    return run
  }
  function cancel(w) {
    const was_running = busy(w.summary.status)
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].w === w) pending.splice(i, 1)[0].run.status = 'cancelled'
    }
    if (w.current) {
      w.cancelled = true
      w.summary.status = 'cancelling'
      w.handle.agent.cancel({ kind: 'user' })
    } else if (was_running) w.summary.status = 'idle'
    return { ...ref(w.summary), was_running, cancelled: was_running, queue_kept: false }
  }

  function policy(a, g) {
    const subagents = a.subagents ?? 'deny', team_mode = a.team_mode ?? 'deny'
    for (const [mode, gate] of [[subagents, 'subagents'], [team_mode, 'teamMode']]) {
      if (mode !== 'deny' && (mode !== 'allow' || !config.permissions?.[gate] || !g.scopes.includes('subagents:control'))) fail('forbidden')
    }
    const permission_preset = a.permission_preset ?? config.workerPermissionPreset ?? 'workspace-write'
    if (!['workspace-write', 'read-only', 'danger-full-access'].includes(permission_preset) ||
      (permission_preset === 'danger-full-access' && config.workerPermissionPreset !== permission_preset)) fail('forbidden')
    return { subagents, team_mode, permission_preset, approval_policy: a.approval_policy ?? config.workerApprovalPolicy ?? 'never' }
  }
  async function spawn(a, g, batch) {
    const p = policy(a, g)
    if (!!a.cwd === !!a.project_id) fail('cwd_required')
    const worktree = a.isolation?.mode === 'worktree'
    if (worktree && !ctx.get('worktrees')) fail('isolation_unavailable')
    if (a.isolation?.fetch) fail('forbidden')
    const registry = ctx.workspaceRegistry
    let workspace = a.project_id ? registry.get(a.project_id) : null
    if (a.project_id && !workspace) fail('project_not_found')
    const cwd = await resolveDirectory(workspace?.path ?? a.cwd)
    workspace ??= registry.list().find(x => x.path === cwd)
    const selection = config.defaultModel ?? await ctx.agentDefaultModel.currentSelection()
    const model = await modelSelection(ctx, { provider: a.provider ?? selection?.provider, model: a.model ?? selection?.model,
      reasoning_effort: a.reasoning_effort === undefined ? config.defaultReasoningEffort : a.reasoning_effort, max_tokens: a.max_tokens })
    if (!workspace && a.create_project) {
      workspace = registry.get((await createProject(ctx, cwd, a.project_title)).project.project_id)
    }
    const worker_id = id('w_').replaceAll('-', ''), name = a.name ?? 'worker-' + worker_id.slice(2, 10)
    if (all().some(w => w.owner === g.id && w.summary.name === name && w.summary.status !== 'closed')) fail('worker_name_conflict')
    const summary = { worker_id, session_id: id('session-'), name, cwd, model, policy: p, batch_id: batch?.batch_id ?? null,
      project_id: workspace?.id ?? null, status: 'queued', created_at: now(), updated_at: now() }
    if (a.images && !a.prompt?.trim()) fail('invalid_arguments')
    const images = await admitImages(ctx, config, g, summary, a.images)
    const w = { summary, owner: g.id, runs: [], canAnswerQuestions: g.scopes.includes('workers:read') && g.scopes.includes('workers:control') }
    workers.set(worker_id, w)
    try {
      w.baseline = await baseline(cwd)
      await mount(ctx, w, workspace)
      if (worktree) {
        const { path, branch, baseCommit, repositoryRoot } = await ctx.get('worktrees').create(w.handle.agent, {
          name: a.isolation.name ?? 'swarm-' + worker_id, from: a.isolation.from,
        })
        w.worktree = { path, branch, base_commit: baseCommit, repository_root: repositoryRoot }
        summary.cwd = await resolveDirectory(path)
        w.baseline = await baseline(path)
      }
      if (disposed || batch?.cancelled) {
        fail('cancelled')
      }
      summary.status = 'idle'
      w.ready = true
      if (a.prompt) enqueue(w, a.prompt, batch, images)
      else save()
      return w
    } catch (error) {
      workers.delete(worker_id)
      await w.handle?.dispose()
      throw error
    }
  }

  async function startBatch(a, g) {
    validateDag(a.tasks)
    const tasks = a.tasks.map(t => {
      const spec = { ...a.defaults, ...t }
      if (!t.cwd && !t.project_id) Object.assign(spec, { cwd: a.cwd, project_id: a.project_id })
      if (!!spec.cwd === !!spec.project_id || !spec.prompt) fail('invalid_arguments')
      policy(spec, g)
      return { id: t.id, spec, status: 'queued' }
    })
    const b = { batch_id: id('b_'), owner: g.id, active: 0, limit: Math.min(capacity(), a.max_concurrency ?? capacity()),
      tasks, status: 'running' }
    batches.set(b.batch_id, b)
    const launch = task => task.done ??= (async () => {
      const deps = (task.spec.depends_on ?? []).map(key => tasks.find(t => t.id === key))
      await Promise.all(deps.map(launch))
      if (disposed || b.cancelled) { task.status = 'cancelled'; return }
      if (deps.some(t => t.status !== 'completed')) { task.status = 'skipped'; return }
      try {
        const w = await spawn({ create_project: a.create_project, project_title: a.project_title, ...task.spec }, g, b)
        const run = w.runs[0]
        Object.assign(task, ref(w.summary), { run_id: run.run_id })
        while (!disposed && busy(run.status)) {
          task.status = run.status
          await sleep(50)
        }
        task.status = run.status
      } catch (error) {
        task.status = b.cancelled ? 'cancelled' : 'error'
      }
    })()
    b.done = Promise.all(tasks.map(launch)).then(() => {
      b.status = b.cancelled ? 'cancelled' : tasks.every(t => t.status === 'completed') ? 'completed' : 'error'
      for (const t of tasks) delete t.spec
    })
    if (a.wait) await wait(a, () => !busy(b.status))
    return { batch_id: b.batch_id, status: b.status, pending: busy(b.status),
      tasks: tasks.map(({ spec, done, ...task }) => task) }
  }
  async function result(w, run, a) {
    if (!run) fail('run_not_found')
    if (a.wait) await wait(a, () => !busy(run.status))
    const max = a.max_chars ?? 30000
    if (run.final_text == null && run.output_seq != null) {
      const e = (await eventsOf(w)).find(e => e.seq === run.output_seq && e.type === 'assistant/message')
      if (e) run.final_text = messageText(e)
    }
    return { ...run, final_text: run.final_text?.slice(0, max) ?? null, pending: busy(run.status),
      truncated: (run.final_text?.length ?? 0) > max }
  }

  function workerView(w) {
    const count = w.pending_requests?.length ?? 0
    return { ...w.summary, pending_request_count: count, status: count ? 'needs_input' : w.summary.status }
  }

  async function dispatch(name, a, g) {
    if (disposed) fail('server_stopped')
    if (['dsh_list_providers', 'dsh_list_models', 'dsh_get_model_capabilities'].includes(name)) return catalog(ctx, name, a)
    if (name === 'dsh_list_projects') return paginate('projects', ctx.workspaceRegistry.list().map(project), a)
    if (name === 'dsh_delete_project') {
      const workspace = ctx.workspaceRegistry.get(a.project_id)
      if (!workspace) fail('project_not_found')
      if (all().some(w => w.summary.project_id === a.project_id && busy(w.summary.status))) fail('project_busy')
      await ctx.workspaceController.delete({ workspaceId: workspace.id })
      if (ctx.workspaceRegistry.get(workspace.id)) fail('project_delete_failed')
      return { project_id: workspace.id, removed: true, files_deleted: false }
    }
    const personal = !a.worker_id && a.session_id && ['dsh_get_session', 'dsh_get_history'].includes(name) &&
      !all().some(w => w.summary.session_id === a.session_id)
    if (name.endsWith('_conversation') || personal || (name === 'dsh_list_sessions' && a.scope === 'all')) {
      if (!config.permissions.existingConversations || !g.scopes.includes('conversations:read')) fail('forbidden')
      const controller = ctx.get('sessionController')
      if (!controller) fail('existing_conversations_unavailable')
      const { items } = await controller.list({}, AbortSignal.timeout(10000))
      const managed = new Map(all().map(w => [w.summary.session_id, w]))
      const projects = new Map()
      for (const p of ctx.workspaceRegistry.list()) for (const sid of p.sessionIds) projects.set(sid, p.id)
      const archived = new Set(ctx.workspaceRegistry.archivedSessionIds)
      const rows = []
      for (const item of items) {
        const sid = item.sessionId
        const w = managed.get(sid)
        if (item.origin || item.parentSessionId || (w && !owns(w, g))) continue
        const title = item.projections?.values.title
        rows.push({ session_id: sid, title: typeof title === 'string' ? title : title?.title ?? w?.summary.name ?? '',
          managed: !!w, worker_id: w?.summary.worker_id, project_id: projects.get(sid) ?? null, cwd: item.cwd,
          updated_at: new Date(item.updatedAt).toISOString(), running: item.running,
          status: archived.has(sid) ? 'archived' : item.running ? 'running' : 'idle' })
      }
      if (name === 'dsh_list_sessions') {
        const matching = rows.filter(s => (!a.project_id || s.project_id === a.project_id) &&
          (!a.query || s.title.includes(a.query)) && (!a.status || a.status === 'all' || a.status === s.status))
        return { ...paginate('sessions', matching, a), scope: 'all' }
      }
      const sessionId = a.session_id
      const row = rows.find(s => s.session_id === sessionId && !s.managed)
      if (!row) fail('session_not_found')
      if (name === 'dsh_get_session') return { ...row, origin: 'ordinary', state: { running: row.running } }
      if (name === 'dsh_get_history') {
        const snapshot = await ctx.sessionQuery.readSession(sessionId)
        if (!snapshot) fail('session_not_found')
        return history({ summary: row }, snapshot.events, a)
      }
      if (name === 'dsh_archive_conversation') {
        if (row.running) fail('session_busy')
        if (a.archived) await ctx.workspaceController.archiveSession({ sessionId, stopActivity: false })
        else await ctx.workspaceController.unarchiveSession({ sessionId })
        return { session_id: sessionId, archived: a.archived }
      }
      if (name === 'dsh_rename_conversation') {
        const result = await controller.rename({ sessionId, title: a.title })
        return { session_id: sessionId, title: result.title }
      }
      if (name !== 'dsh_prompt_conversation') fail('invalid_arguments')
      if (row.status === 'archived' || row.running) fail('session_busy')
      if (!a.message.trim()) fail('invalid_arguments')
      const images = a.images ? await encodedImages(a.images) : []
      const requestId = id('')
      const result = await controller.prompt({ sessionId, requestId, mode: 'queue',
        content: [{ type: 'text', text: a.message }, ...images] }, AbortSignal.timeout(10000)).catch(error => {
        if (error.code === 'session/attachment-invalid') fail('invalid_image')
        throw error
      })
      return { session_id: sessionId, request_id: requestId, accepted: result.accepted }
    }
    if (name === 'dsh_create_project') return createProject(ctx, a.path, a.title)
    if (name === 'dsh_open_project') {
      const path = a.path && await resolveDirectory(a.path)
      const p = project(a.project_id ? ctx.workspaceRegistry.get(a.project_id) : ctx.workspaceRegistry.list().find(x => x.path === path))
      const worker = a.create_blank_session && (await spawn({ project_id: p.project_id }, g)).summary
      return { project: p, worker: worker || undefined, ui: { reveal_requested: !!a.reveal, revealed: false, reason: 'no-ui' } }
    }
    if (name === 'dsh_spawn') {
      const w = await spawn(a, g)
      const run = w.runs[0]
      const output = a.wait && run ? await result(w, run, a) : null
      return { worker: w.summary, policy: w.summary.policy, worktree: w.worktree, run: run && { ...run, final_text: undefined },
        result: output, pending: busy(w.summary.status), timed_out: !!output?.pending }
    }
    if (name === 'dsh_batch') return startBatch(a, g)
    const b = a.batch_id && batches.get(a.batch_id)
    if (a.batch_id && (!b || !owns(b, g))) fail('batch_not_found')
    const selected = () => a.worker_ids ? a.worker_ids.map(worker_id => lookup({ worker_id }, g))
      : a.worker_id || a.session_id ? [lookup(a, g)] : all().filter(w => owns(w, g) && (!b || w.summary.batch_id === b.batch_id))
    if (name === 'dsh_list_workers' || name === 'dsh_list_sessions') {
      const rows = selected().map(workerView).filter(s =>
        (!a.project_id || s.project_id === a.project_id) && (!a.query || s.name.includes(a.query)) &&
        (a.include_closed || s.status !== 'closed') && (!a.status || a.status === 'all' ||
          (a.status === 'active' ? s.status !== 'closed' : a.status === s.status)))
      rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      if (name === 'dsh_list_workers') return paginate('workers', rows, a)
      return { ...paginate('sessions', rows.map(s => ({ ...s, title: s.name, managed: true })), a), scope: 'managed' }
    }
    if (name === 'dsh_get_usage') {
      const groups = [], events = []
      for (const w of selected()) {
        const log = (await eventsOf(w)).filter(e => !a.since || new Date(e.time) >= new Date(a.since))
        events.push(...log)
        groups.push({ key: w.summary.worker_id, usage: usage(log) })
      }
      return { totals: usage(events), groups, coverage: { source: 'session_events', includes_auxiliary_calls: false,
        pricing_status: 'unknown' }, as_of: now() }
    }
    if (name === 'dsh_status') return { workers: selected().map(w => ({ ...workerView(w), current_run: w.current ?? null,
      pending_input: w.pending_requests?.map(r => r.kind) ?? [],
      ...(a.include_requests === false ? {} : { pending_requests: (w.pending_requests ?? []).map(
        ({request_id,kind,created_at,expires_at}) => ({request_id,kind,created_at,expires_at})) }),
      queue_count: pending.filter(j => j.w === w).length })), batch: b && { batch_id: b.batch_id, status: b.status } }
    if (name === 'dsh_wait') {
      const elapsed = await wait(a, () => {
        const list = selected()
        if (a.stop_on_input !== false && list.some(w => w.pending_requests?.length)) return true
        if (a.mode === 'any') return list.some(w => !busy(w.summary.status))
        return !busy(b?.status) && list.every(w => !busy(w.summary.status))
      })
      const input = selected().some(w => w.pending_requests?.length)
      return { ...elapsed, status: elapsed.timed_out ? 'timeout' : input ? 'needs_input' : 'settled', pending: elapsed.timed_out || input,
        targets: selected().map(w => {
          const run = w.current ?? w.runs.at(-1)
          const count = w.pending_requests?.length ?? 0
          return { ...ref(w.summary), status: count ? 'needs_input' : run?.status ?? w.summary.status,
            pending_request_count: count, run_id: run?.run_id }
        }) }
    }
    if (name === 'dsh_cancel') {
      if (!a.worker_id && !a.session_id && !a.worker_ids && !b) fail('invalid_arguments')
      if (a.keep_inbox) fail('keep_inbox_unavailable')
      if (b) b.cancelled = true
      const list = selected()
      const targets = list.map(cancel)
      if (a.wait) await wait(a, () => list.every(w => !busy(w.summary.status)))
      return { cancelled: targets.some(t => t.cancelled), targets, pending: list.some(w => busy(w.summary.status)) }
    }
    const w = lookup(a, g)
    const s = w.summary
    if (name === 'dsh_get_session') return { ...workerView(w), worker: workerView(w), origin: 'ordinary',
      state: { running: busy(s.status), active: !!w.handle }, usage: usage(await eventsOf(w)) }
    if (name === 'dsh_get_history') return history(w, await eventsOf(w), a)
    if (name === 'dsh_result') return result(w, a.run_id ? w.runs.find(r => r.run_id === a.run_id) : w.runs.at(-1), a)
    if (name === 'dsh_close' && s.status === 'closed') return { ...ref(s), closed: true, already_closed: true }
    if (s.status === 'offline' && name === 'dsh_send_message') {
      policy(s.policy, g)
      if (w.resuming || ctx.agents.get(s.session_id)) fail('worker_busy')
      w.resuming = (async () => {
        if (await resolveDirectory(s.cwd) !== s.cwd) fail('project_invalid_path')
        await mount(ctx, w, null, true)
      })().finally(() => { delete w.resuming })
      await w.resuming
      s.status = 'idle'
    }
    if (name === 'dsh_close' && s.status === 'offline' && !w.resuming && !a.archive_session) {
      s.status = 'closed'
      save()
      return { ...ref(s), closed: true, already_closed: false, session_kept: true }
    }
    if (!w.ready || !w.handle || w.closing || w.resuming) fail('worker_closed')
    if (name === 'dsh_send_message') {
      const current = w.current
      const model = s.model
      const images = await admitImages(ctx, config, g, s, a.images)
      if (model !== s.model || w.closing || !w.handle) fail('worker_busy')
      if (w.owner === g.id) w.canAnswerQuestions = g.scopes.includes('workers:read') && g.scopes.includes('workers:control')
      let run
      if (a.mode === 'steer' && current) {
        await verify(ctx, w)
        if (w.current !== current || w.cancelled) fail('worker_busy')
        w.handle.agent.steer(userMessage(a.message, images))
        run = w.current
      } else run = enqueue(w, a.message, undefined, images)
      const output = a.wait && await result(w, run, a)
      return { ...ref(s), run_id: run.run_id, request_id: run.request_id, accepted: true, mode: a.mode ?? 'queue',
        pending: busy(run.status), status: run.status, waited: !!a.wait, result: output || null }
    }
    if (name === 'dsh_close') {
      if (w.worktree && a.archive_session && a.cleanup_worktree !== 'if_clean') fail('cleanup_not_authorized')
      if (busy(s.status) && !a.stop_running) fail('worker_busy')
      w.closing = true
      const target = cancel(w)
      await w.execution
      await w.handle.dispose()
      w.handle = null
      s.status = 'closed'
      save()
      if (a.archive_session) await ctx.workspaceController.archiveSession({ sessionId: s.session_id, stopActivity: false })
      return { ...target, closed: true, session_kept: true, session_archived: !!a.archive_session, already_closed: false }
    }
    if (busy(s.status)) fail('worker_busy')
    if (name === 'dsh_set_subagent_policy') {
      const p = s.policy
      const changed = ['subagents','team_mode'].filter(key => a[key] && a[key] !== p[key])
      for (const key of ['subagents', 'team_mode']) {
        if (a[key] === 'allow' && p[key] !== 'allow') fail('policy_requires_new_worker')
      }
      if (a.subagents === 'deny') p.subagents = 'deny'
      if (a.team_mode === 'deny') p.team_mode = 'deny'
      w.restrict()
      if (p.team_mode === 'deny') await ctx.agentTeams.setEnabled(w.handle.agent, false)
      await verify(ctx, w)
      save()
      return { ...ref(s), policy: p, changed, observed: { delegation_tools_visible: p.delegation_tools_visible,
        team_enabled: p.team_effective, tool_count: ctx.tools.getAll(w.handle.agent).length } }
    }
    if (name === 'dsh_set_model' || name === 'dsh_set_reasoning') {
      const model = await modelSelection(ctx, { ...s.model, ...a })
      if (busy(s.status) || w.closing) fail('worker_busy')
      await w.handle.agent.model.select(nativeModel(model))
      s.model = model
      save()
      return { ...ref(s), model }
    }
    fail('unsupported_tool')
  }
  return Object.assign(dispatch, { lookup, entries: all, list: () => all().map(w => w.summary), async dispose() {
    disposed = true
    for (const w of all()) cancel(w)
    await Promise.all(all().map(async w => {
      await w.execution
      await w.handle?.dispose()
    }))
  } })
}
