import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, symlinkSync, mkdirSync } from 'node:fs'
import { join, parse } from 'node:path'
import { tmpdir, homedir } from 'node:os'
import { resolveDirectory } from '../src/worker-native.js'
import { setTimeout as sleep } from 'node:timers/promises'
import { createWorkers, validateDag } from '../src/workers.js'

const grant = { id: 'aabbccdd', scopes: ['workers:read','workers:control'] }
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'swarm-workers-'))
  const sessions = new Map()
  const check = { active: 0, peak: 0, messages: [] }
  async function create({ sessionId, resumeSessionId, setup }) {
    const key = sessionId ?? resumeSessionId
    const events = sessions.get(key) ?? []
    sessions.set(key, events)
    const agent = {
      session: { readEvents: async () => events.slice(), events },
      followup(message) {
        check.active++
        check.peak = Math.max(check.peak, check.active)
        check.messages.push(message.content[0].text)
      },
      async whenIdle() {
        await sleep(40)
        check.active--
        events.push({ seq: events.length, type: 'assistant/message', data: {
          message: { content: [{ type: 'text', text: 'private answer' }] }, usage: { outputTokens: 2 },
        } })
        events.push({ seq: events.length, type: 'turn/end', data: { reason: { kind: 'completed' } } })
      },
    }
    await setup({ tools: {
      restrict({ deny }) { assert.ok(deny.includes('subagent')) },
      guard(callback) { assert.ok(callback({ agent, name: 'workflow' })) },
    } }, agent)
    return { agent, dispose() {} }
  }
  const ctx = {
    profileContext: { home }, agents: { create, resume: create, get() {} },
    agentPresets: { mount() {} }, agentTeams: { setEnabled() {}, isEnabled: () => false },
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
    llm: { isModelInCatalog: () => true, resolveCallConfig: o => o },
    approval: { overrideOf: () => 'never', setPolicy() {} },
    permissionPresets: { set(s, mode) { s.events.push({ type: 'sandbox/mode', data: { mode } }) } },
    workspaceRegistry: { list: () => [] },
    tools: { getAll: () => [] },
    sessionQuery: { readSession: async key => ({ events: sessions.get(key), inheritedEventCount: 0 }) },
  }
  const config = { maxConcurrentWorkers: 2 }
  const dispatch = createWorkers(ctx, config)
  t.after(async () => {
    await dispatch.dispose()
    rmSync(home, { recursive: true, force: true })
  })
  return { dispatch, home, ctx, config, check }
}

test('reject unsafe worker paths and redirected sensitive directories', async t => {
  const { home } = fixture(t)
  const hidden = join(home, '.dsh')
  mkdirSync(hidden)
  const link = join(home, 'redirect')
  symlinkSync(hidden, link, 'junction')
  for (const path of ['//host/share', '//?/C:/', '//./C:/', '.', homedir(), parse(home).root,
    join(home, '.codex', 'data'), hidden, link]) {
    await assert.rejects(resolveDirectory(path), /forbidden|project_invalid_path/)
  }
})

test('invalid task graphs rejected before dispatch', () => {
  for (const tasks of [
    [{ id: 'one' }, { id: 'one' }],
    [{ id: 'one', depends_on: ['missing'] }],
    [{ id: 'one', depends_on: ['two'] }, { id: 'two', depends_on: ['one'] }],
  ]) assert.throws(() => validateDag(tasks), { code: 'invalid_arguments' })
})

test('delegation leaks stop delivery and other tokens cannot see managed sessions', async t => {
  const { dispatch, home, ctx, check } = fixture(t)
  const args = { cwd: home, prompt: 'private prompt' }
  await assert.rejects(dispatch('dsh_spawn', { ...args, subagents: 'allow' }, grant), { code: 'forbidden' })
  ctx.tools.getAll = () => [{ name: 'subagent' }]
  await assert.rejects(dispatch('dsh_spawn', args, grant), { code: 'subagent_policy_unavailable' })
  assert.equal(check.messages.length, 0)
  ctx.tools.getAll = () => []
  const { worker } = await dispatch('dsh_spawn', { cwd: home }, grant)
  await assert.rejects(dispatch('dsh_get_session', worker, { ...grant, id: 'bbbbbbbb' }), { code: 'worker_not_found' })
  await assert.rejects(dispatch('dsh_set_subagent_policy', { ...worker, team_mode: 'allow' }, grant),
    { code: 'policy_requires_new_worker' })
})

test('timeout preserves work, metadata excludes transcript, restart resumes on explicit followup', async t => {
  const { dispatch, home, ctx, config } = fixture(t)
  const { worker, pending } = await dispatch('dsh_spawn', { cwd: home, prompt: 'private prompt', wait: true, timeout_ms: 1 }, grant)
  assert.match(worker.worker_id, /^w_[a-z0-9]{6,32}$/)
  assert.ok(pending)
  const args = { worker_id: worker.worker_id, wait: true }
  assert.equal((await dispatch('dsh_result', args, grant)).final_text, 'private answer')
  await dispatch.dispose()
  assert.doesNotMatch(readFileSync(join(home, 'swarm-mcp', 'worker-state.json'), 'utf8'), /private/)
  const again = createWorkers(ctx, config)
  assert.equal(again.list()[0].status, 'offline')
  assert.equal((await again('dsh_result', args, grant)).final_text, 'private answer')
  assert.equal((await again('dsh_send_message', { ...args, message: 'again' }, grant)).status, 'completed')
  await again.dispose()
})

test('batch respects global limit and review waits for both tasks', async t => {
  const { dispatch, home, check } = fixture(t)
  const batch = await dispatch('dsh_batch', { cwd: home, max_concurrency: 5, wait: true, tasks: [
    { id: 'a', prompt: 'first' }, { id: 'b', prompt: 'second' }, { id: 'c', prompt: 'third' },
    { id: 'd', prompt: 'review', depends_on: ['a','b','c'] },
  ] }, grant)
  assert.equal(batch.status, 'completed')
  assert.equal(check.messages.at(-1), '[DSH Swarm worker] review')
  assert.ok(check.peak <= 2)
})

test('thirty independent tasks queue at five active turns without a paid provider', async t => {
  const { dispatch, home, check, config } = fixture(t)
  config.maxConcurrentWorkers = 5
  const tasks = Array.from({length:30}, (_,i)=>({id:'job'+i,prompt:'job'+i}))
  const result = await dispatch('dsh_batch',{cwd:home,tasks,max_concurrency:30,wait:true},grant)
  assert.equal(result.status,'completed')
  assert.equal(new Set(check.messages).size,30)
  assert.ok(check.peak > 1 && check.peak <= 5)
})
