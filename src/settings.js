import {createHash} from 'node:crypto'
import {fail} from './worker-native.js'
const keys=['enabled','host','port','allowLan','autoStart','maxConcurrentWorkers','defaultModel','defaultReasoningEffort','permissions','wait','rateLimit','interaction']
export function settings(c) {
  const settings=Object.fromEntries(keys.map(k=>[k,c[k]]))
  return {settings,revision:createHash('sha256').update(JSON.stringify(settings)).digest('hex'),pending_restart_fields:[]}
}
export async function update(ctx,c,a) {
  const editor=ctx.get('configEditor')
  const entry=ctx.fiber.entry
  if (!editor || !entry) fail('read_only')
  const patch=a.patch
  const changed=Object.keys(patch)
  if (changed.includes('interaction')) {
    const grace=patch.interaction?.questionGraceMs
    if (!Number.isInteger(grace) || grace<0 || grace>60000 ||
        Object.keys(patch.interaction).length!==1) fail('invalid_arguments')
  }
  if (changed.some(k=>!keys.includes(k))) fail('invalid_arguments')
  if (patch.allowLan || patch.host!==undefined && !['127.0.0.1','::1'].includes(patch.host)) fail('invalid_arguments')
  if (patch.permissions && Object.entries(patch.permissions).some(([k,v])=>!Object.hasOwn(c.permissions,k) ||
      (k==='filesystemAccess' ? !['none','workspace'].includes(v) : typeof v!=='boolean'))) fail('invalid_arguments')
  if (/dshmcp_|sk-[a-zA-Z0-9_-]{20}|__proto__|password|apiKey|tokenHash/i.test(JSON.stringify(patch))) fail('invalid_arguments')
  await editor.edit(entry,current=>{
    if (a.expected_revision && a.expected_revision!==settings(c).revision) fail('revision_conflict')
    const result={...current,...patch}
    if (patch.interaction) result.interaction={...current.interaction,...patch.interaction}
    if (patch.permissions) result.permissions={...current.permissions,...patch.permissions}
    return result
  })
  const pending_restart_fields=changed.filter(k=>['host','port','allowLan'].includes(k))
  return {changed,restart_required:!!pending_restart_fields.length,pending_restart_fields}
}
