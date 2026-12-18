import {isDeepStrictEqual} from 'node:util'
import { fail } from './worker-native.js'

const ns = 'llm-pi-ai'

function validate(profile, key) {
  if (!profile || Array.isArray(profile) || typeof profile !== 'object') fail('invalid_provider_profile')
  if (key !== undefined && !profile.apiKeyEnv) fail('api_key_env_required')
  const serialized = JSON.stringify(profile)
  if (/"(?:headers|authorization|apiKey|token|password|__proto__|constructor|prototype)"\s*:/i.test(serialized)
      || (key !== undefined && (!key.trim() || serialized.includes(JSON.stringify(key).slice(1,-1))))) {
    fail('invalid_provider_profile')
  }
  if (profile.baseURL) {
    const url = URL.parse(profile.baseURL)
    const local = url?.protocol === 'http:' && ['127.0.0.1','[::1]'].includes(url.hostname)
    if (!url || (!local && url.protocol !== 'https:') || url.username || url.password ||
        url.search || url.hash) fail('invalid_provider_profile')
  }
}

export async function provider(ctx, name, args) {
  const { route_id: id, profile, api_key: key } = args
  if (!/^[a-z][a-z0-9-]{1,47}$/.test(id) || id === 'constructor') fail('invalid_provider_profile')
  const rows = ctx.llm.listConfigurableProviders()
  const row = rows.find(r => r.provider === id)
  const active = ctx.llm.listProviders().some(r => r.id === id)
  const describe = () => ctx.settings.describe({redactSecrets:true}).find(r => r.ns === ns)
  const current = describe()
  if (!current || ['deepseek-account','deepseek-official'].includes(id) ||
      (row && (row.settingsNs !== ns || row.settingsPath?.[0] !== 'providers' || row.settingsPath[1] !== id)) ||
      (active && !row)) fail('unsupported_provider_kind')
  const previous = current.user?.providers?.[id]
  if (current.base?.providers?.[id]) fail('read_only')
  if (args.expected_revision !== undefined && String(current.revision) !== args.expected_revision) fail('settings_conflict')
  const remove = name === 'dsh_remove_provider'
  if (name === 'dsh_add_provider' && (active || previous)) fail('provider_exists')
  if (remove && args.restore_after_remove) {
    if (args.delete_credential || !previous || !row || !active) fail('invalid_arguments')
    if (current.secrets?.some(s => s.set && s.path[0] === 'providers' && s.path[1] === id)) fail('protected_profile')
    validate(previous)
    const original = structuredClone(previous)
    await write(undefined,current.revision)
    const absent = !ctx.llm.listProviders().some(r => r.id === id)
    try {
      const state = describe()
      if (state.user?.providers?.[id]) fail('settings_conflict')
      await write(original,state.revision)
    } catch (error) {
      fail('provider_restore_failed')
    }
    const restored = describe()
    if (!isDeepStrictEqual(restored.user?.providers?.[id],original) ||
        !ctx.llm.listProviders().some(r => r.id === id)) fail('provider_restore_failed')
    return {route_id:id, removed:absent, restored:true, revision:String(restored.revision)}
  }
  if (!previous && remove) return {removed:true, route_id:id, already_absent:true, credential:null, warning:null}
  if (!previous && name === 'dsh_update_provider') fail('provider_not_found')
  // Only custom routes with an explicit, private reference may receive credentials.
  const owned = 'DSH_SWARM_' + id.toUpperCase().replaceAll('-','_') + '_API_KEY'
  if ((previous && previous.apiKeyEnv !== owned) ||
      Object.entries(current.value?.providers ?? {}).some(([route,p]) => route !== id && p.apiKeyEnv === owned)) {
    fail('forbidden')
  }
  if (!remove) {
    validate(profile,key)
    if (!profile.apiKeyEnv) fail('api_key_env_required')
    if (profile.apiKeyEnv !== owned || (previous && profile.baseURL !== previous.baseURL)) fail('forbidden')
    if (!['openai-completions','openai-responses','anthropic-messages','google-generative-ai'].includes(profile.api)
        || !profile.baseURL || !Array.isArray(profile.models) || !profile.models.length) fail('invalid_provider_profile')
    if (!previous && (await ctx.credentials.describe(owned)).configured) fail('forbidden')
  }
  async function write(value, revision) {
    const path = ['providers',id]
    const op = value ? {op:'set',path,value} : {op:'unset',path}
    await ctx.settings.mutate(ns,[op],revision)
  }
  try {
    await write(remove ? undefined : profile, current.revision)
  } catch (error) {
    fail(error.constructor?.name === 'SettingsConflictError' ? 'settings_conflict' : 'invalid_provider_profile')
  }
  const revision = describe().revision
  if (remove) {
    const ref = previous.apiKeyEnv
    const result = {removed:true, route_id:id, already_absent:false, warning:null,
      credential: ref ? {ref,deleted:false,kept:true,error:null} : null}
    if (ref && args.delete_credential) {
      try {
        await ctx.credentials.unset(ref)
        result.credential = {ref,deleted:true,kept:false,error:null}
      } catch (error) {
        result.credential.error = {code:'credential_delete_failed'}
        result.warning = 'credential_delete_failed'
      }
    } else if (ref) result.warning = 'Credential retained'
    return result
  }
  if (key !== undefined) {
    try {
      await ctx.credentials.set(profile.apiKeyEnv,key)
    } catch (error) {
      // The settings mutation returns void. Never undo a concurrent edit.
      if (revision !== current.revision + 1) fail('partial_failure')
      try {
        await write(previous,revision)
      } catch (rollbackError) {
        fail('partial_failure')
      }
      fail('credential_write_failed')
    }
  }
  return {provider:{id,configured:true,kind:'pi_ai'}, changed:true, revision:String(revision),
    credential:key === undefined ? null : {ref:profile.apiKeyEnv,configured:true}, warning:null}
}
