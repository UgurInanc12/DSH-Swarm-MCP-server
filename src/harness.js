import { fail } from './worker-native.js'

// Only reviewed rc.4 forms. Third-party plugins can register arbitrary data,
// including credentials or shell commands, without marking them as secrets.
const forms = new Set([
  'session-log-deepseek', 'agent-default-model', 'agent-preset-registry', 'pwsh-sandbox',
  'permission', 'subagent', 'web', 'web-search-deepseek', 'web-deepseek-api', 'system-prompt',
  'agent-loop', 'subagent-model-selection-settings', 'ui-context-menu', 'ui-account-notifications',
  'ui-theme', 'locale', 'shortcuts', 'ui-sidebar-documentpreview', 'ui-settings', 'ui-settings-general',
  'ui-settings-models', 'ui-settings-account', 'connection', 'ui-conversation', 'ui-chat',
  'action-cards', 'ui-workspace', 'app-cast'
])
const protectedKey = /^(?:__proto__|constructor|prototype)$|apiKey|password|credential|secret|authorization|accessToken|privateKey|developerTools/i
function safe(value, depth = 0) {
  if (depth > 20) return false
  if (typeof value === 'string') return !/\$\{|dshmcp_|sk-[A-Za-z0-9_-]{20,}|Bearer\s+/i.test(value)
  return !value || typeof value !== 'object' ||
    Object.entries(value).every(([key, v]) => !protectedKey.test(key) && safe(v, depth + 1))
}

function fields(row) {
  if (!forms.has(row.ns)) return []
  const schema = row.schema
  const dict = schema?.refs?.[schema.uid]?.dict ?? {}
  return Object.keys(dict).filter(k => !protectedKey.test(k) &&
    !row.secrets?.some(s => !s.path.length || s.path[0] === k) && safe(row.value?.[k]))
}

export async function harness(ctx, name, a) {
  const describe = () => ctx.settings.describe({ redactSecrets: true })
  const rows = describe()
  if (name === 'dsh_describe_harness_settings' && !a.namespace) {
    return { sections: rows.map(row => ({ namespace: row.ns, revision: row.revision, fields: fields(row) })) }
  }
  const row = rows.find(r => r.ns === a.namespace)
  if (!row) fail('settings_not_found')
  const keys = fields(row)
  if (!keys.length) fail('settings_protected')
  if (name === 'dsh_describe_harness_settings') {
    const { refs, uid } = row.schema
    const types = Object.fromEntries(keys.map(k => [k, refs[refs[uid].dict[k]]?.type]))
    return { namespace: row.ns, revision: row.revision, fields: keys, types,
      values: Object.fromEntries(keys.filter(k => Object.hasOwn(row.value, k)).map(k => [k, row.value[k]])) }
  }
  if (a.expected_revision !== row.revision) fail('revision_conflict')
  for (const op of a.operations) {
    if (!keys.includes(op.path[0]) || op.path.some(k => protectedKey.test(k)) ||
        (op.op === 'set') !== Object.hasOwn(op, 'value') || !safe(op.value)) fail('invalid_arguments')
  }
  try {
    await ctx.settings.mutate(row.ns, a.operations, row.revision)
  } catch (error) {
    fail(error.code === 'SETTINGS_CONFLICT' ? 'revision_conflict' : 'invalid_settings')
  }
  return { namespace: row.ns, revision: describe().find(r => r.ns === row.ns)?.revision }
}
