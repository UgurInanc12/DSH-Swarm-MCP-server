import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, normalize, parse } from 'node:path'

export function fail(code) {
  throw Object.assign(new Error(code), { code })
}

export const id = prefix => prefix + randomUUID()
export const now = () => new Date().toISOString()

export function checkDirectory(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || /^[\\/]{2}/.test(path) ||
      (process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(path) || path.slice(2).includes(':')))) fail('project_invalid_path')
  const canonical = normalize(path).toLowerCase()
  const key = canonical.replace(/[\\/]+$/, '')
  if (canonical === parse(canonical).root || key === homedir().toLowerCase() ||
    canonical.split(/[\\/]+/).some(part => ['.dsh','.codex','.hindsight','.ssh','.aws','.azure','.gnupg','.git',
      'programdata','windows','program files','program files (x86)'].includes(part.replace(/[. ]+$/, '')))) fail('forbidden')
}

export async function resolveDirectory(path) {
  checkDirectory(path)
  let dir
  try {
    dir = await realpath(path)
  } catch (error) {
    if (error.code !== 'ENOENT') fail('project_invalid_path')
    fail('cwd_not_found')
  }
  checkDirectory(dir)
  if ((await stat(dir)).isDirectory()) return dir
  fail('cwd_not_found')
}

export function project(w) {
  if (!w) fail('project_not_found')
  return { project_id: w.id, title: w.title, path: w.path, session_count: w.sessionIds.length }
}

export async function createProject(ctx, path, title) {
  const { workspace, created } = await ctx.workspaceController.create({ path: await resolveDirectory(path) })
  if (created && title) await ctx.workspaceController.rename({ workspaceId: workspace.workspaceId, title })
  return { project: project(ctx.workspaceRegistry.get(workspace.workspaceId)), created }
}

function describe(m) {
  return {
    name: m.name, input_modalities: m.inputModalities, context_window: m.contextWindow,
    default_max_tokens: m.defaultMaxTokens, system_prompt_update: m.systemPromptUpdate,
    tool_update: m.toolUpdate,
    reasoning: m.reasoning ? {
      efforts: m.reasoning.efforts.map(({ id, name }) => ({ id, name })),
      default_effort: m.reasoning.defaultEffort ?? null,
    } : null,
  }
}

export async function catalog(ctx, name, a) {
  const { llm } = ctx
  const routes = llm.listProviders().filter(p => !a.provider || p.id === a.provider)
  if (a.provider && !routes.length) fail('provider_not_found')
  if (name === 'dsh_get_model_capabilities') {
    const ref = { provider: a.provider, model: a.model }
    try {
      return { ...ref, available: true, ...describe(await llm.resolveModelInfo(a.provider, a.model)), error: null }
    } catch (error) {
      return { ...ref, available: false, error: { code: 'model_unavailable', message: 'Model unavailable' } }
    }
  }
  if (name === 'dsh_list_models' && a.refresh) {
    if (!a.provider) fail('provider_required')
    const row = llm.listConfigurableProviders().find(r => r.provider === a.provider)
    const ns = 'llm-pi-ai'
    if (row?.settingsNs !== ns || row.settingsPath?.[0] !== 'providers' ||
        row.settingsPath[1] !== a.provider) fail('unsupported_provider_kind')
    const profile = ctx.settings.describe({redactSecrets:true}).find(r => r.ns === ns)?.value?.providers?.[a.provider]
    if (!profile?.baseURL) fail('discovery_unavailable')
    const {baseURL, api} = profile
    const url = URL.parse(baseURL)
    if (!url || url.username || url.password || url.search || url.hash ||
        !(url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1','[::1]'].includes(url.hostname)))) fail('unsafe_endpoint')
    try {
      const found = await llm.discoverModels(ns, {provider:a.provider,baseURL,api}, AbortSignal.timeout(15000))
      return { refreshed:true, failures:[], models:found.map(m => ({provider:a.provider, id:m.id,
        name:m.name, context_window:m.contextWindow, default_max_tokens:m.maxTokens,
        input_modalities:m.inputModalities, source:'discovery'})) }
    } catch (error) {
      fail('discovery_failed')
    }
  }
  const providers = [], models = [], failures = []
  for (const { id, name: label } of routes) {
    const p = { id, label, kind: id.startsWith('deepseek') ? 'deepseek' : 'other', configured: true }
    providers.push(p)
    try {
      const entries = await llm.listModels(id)
      p.status = 'available'
      p.models_count = entries.length
      if (name === 'dsh_list_models') {
        for (const m of entries) {
          const info = a.include_reasoning === false ? m : await llm.resolveModelInfo(id, m.id)
          models.push({ provider: id, id: m.id, ...describe({ ...m, ...info }), source: 'catalog' })
        }
      }
    } catch (error) {
      p.status = 'error'
      failures.push({ provider: id, code: 'model_unavailable' })
    }
  }
  if (name === 'dsh_list_models') return { models, failures, refreshed: false }
  const d = await ctx.agentDefaultModel.currentSelection()
  return { providers, default: d && { provider: d.provider, model: d.model, reasoning_effort: d.reasoningEffort } }
}

export async function modelSelection(ctx, a) {
  const { provider, model, reasoning_effort, max_tokens } = a
  if (!provider || !model || !await ctx.llm.isModelInCatalog(provider, model)) fail('model_unavailable')
  const options = { provider, model, reasoningEffort: reasoning_effort ?? undefined, maxTokens: max_tokens ?? undefined }
  try {
    const call = await ctx.llm.resolveCallConfig(options)
    return { provider, model, reasoning_effort_requested: reasoning_effort ?? null,
      reasoning_effort_effective: call.reasoningEffort ?? null, max_tokens: max_tokens ?? null }
  } catch (error) {
    fail(error.code === 'UNSUPPORTED_REASONING_EFFORT' ? 'reasoning_unsupported' : 'model_unavailable')
  }
}

export function nativeModel(m) {
  return { provider: m.provider, model: m.model, reasoningEffort: m.reasoning_effort_requested ?? undefined }
}

const delegation = ['subagent', 'subagent_fork', 'send_message', 'list_agents', 'wait_agent',
  'interrupt_agent', 'list_subagent_models', 'workflow']
const team = ['team_task_create', 'team_task_list', 'team_task_get', 'team_task_update']

function forbidden(p, name) {
  return (p.subagents === 'deny' && delegation.includes(name)) ||
    (p.team_mode === 'deny' && team.includes(name)) || /(?:^|__)dsh_(spawn|batch|send_message)$/.test(name)
}

export async function verify(ctx, w) {
  const p = w.summary.policy
  const agent = w.handle.agent
  const names = ctx.tools.getAll(agent).map(t => t.name)
  if (names.some(name => forbidden(p, name)) ||
    ctx.agentTeams.isEnabled(agent) !== (p.team_mode === 'allow') ||
    ctx.approval.overrideOf(agent.session) !== p.approval_policy) fail('subagent_policy_unavailable')
  const events = await agent.session.readEvents()
  if (events.findLast(e => e.type === 'sandbox/mode')?.data.mode !== p.permission_preset) fail('permission_policy_unavailable')
  p.delegation_tools_visible = names.filter(n => delegation.includes(n) || team.includes(n))
  p.team_effective = p.team_mode === 'allow'
  p.enforcement = ['restrict', 'guard', 'verified']
}

export async function mount(ctx, w, workspace, resume = false) {
  const { policy: p, cwd, session_id, model } = w.summary
  const options = {
    agentOptions: { ...nativeModel(model), maxTokens: model.max_tokens ?? undefined },
    async setup(scope, agent) {
      await ctx.agentPresets.mount(scope, 'standard')
      w.restrict = () => scope.tools.restrict({ deny: [...delegation, ...team].filter(n => forbidden(p, n)) })
      w.restrict()
      scope.tools.guard(exec => exec.agent === agent && forbidden(p, exec.name)
        ? { reason: 'Worker policy', info: { name: 'WorkerPolicyError', code: 'DELEGATION_FORBIDDEN' } }
        : undefined)
    },
  }
  w.handle = resume
    ? await ctx.agents.resume({ ...options, resumeSessionId: session_id })
    : await ctx.agents.create({ ...options, sessionId: session_id, meta: { cwd, agentPreset: 'standard' } })
  try {
    const agent = w.handle.agent
    await ctx.permissionPresets.set(agent.session, p.permission_preset)
    await ctx.approval.setPolicy(agent, p.approval_policy)
    await ctx.agentTeams.setEnabled(agent, p.team_mode === 'allow')
    await verify(ctx, w)
    if (workspace) await workspace.attachSession(session_id)
  } catch (error) {
    await w.handle.dispose()
    w.handle = null
    throw error
  }
}
