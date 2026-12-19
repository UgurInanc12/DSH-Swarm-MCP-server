import { McpServer, createMcpHandler, fromJsonSchema } from '@modelcontextprotocol/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import catalog from './catalog.json' with {type:'json'}

export const names = Object.keys(catalog.tools)
const schemas = new Map()
function input(name,input) {
  if (!schemas.has(name)) schemas.set(name,fromJsonSchema(JSON.stringify(input).includes('#/$defs/') ?
    {...input,$defs:{WorkerRef:catalog.defs.WorkerRef}} : input))
  return schemas.get(name)
}
export function allowed(name, grant, p, a = {}) {
  const has = s => grant.scopes.includes(s)
  if (!has(catalog.tools[name].scope)) return false
  if (name === 'dsh_delete_project' && !p.projectDeletion) return false
  if (name.endsWith('_conversation') && !(p.existingConversations && has('conversations:read'))) return false
  if (name.endsWith('_harness_settings') && !(p.harnessSettings && has('harness:read'))) return false
  if (name === 'dsh_update_harness_settings' && !p.settingsWrite) return false
  if (name === 'dsh_update_settings' && !p.settingsWrite) return false
  if ((catalog.tools[name].scope === 'providers:manage' || a.refresh) &&
      !(p.providerManagement && has('providers:manage'))) return false
  if (catalog.tools[name].scope === 'filesystem:read' && p.filesystemAccess === 'none') return false
  if (a.scope === 'all' && !(p.existingConversations && has('conversations:read'))) return false
  if (name === 'dsh_set_subagent_policy' && !has('subagents:control')) return false
  for (const x of [a,a.defaults,...(a.tasks ?? [])]) {
    if (x?.subagents === 'allow' && !(p.subagents && has('subagents:control'))) return false
    if (x?.team_mode === 'allow' && !(p.teamMode && has('subagents:control'))) return false
  }
  return true
}
export function handler(config,grant,dispatch) {
  return toNodeHandler(createMcpHandler(() => {
    const server = new McpServer({name:'dsh-swarm-mcp-server',version:'0.2.0'})
    for (const [name,tool] of Object.entries(catalog.tools)) {
      if (!allowed(name,grant,config.permissions)) continue
      server.registerTool(name,{description:tool.description,inputSchema:input(name,tool.input)},async args => {
        try {
          if (!allowed(name,grant,config.permissions,args)) throw Object.assign(Error(),{code:'forbidden'})
          const value = await dispatch(name,args,grant)
          const text = JSON.stringify(value).replace(/dshmcp_[a-f0-9]{8}_[\w-]{43}|sk-[\w-]{20,}/g,'[redacted]')
          return {content:[{type:'text',text}],structuredContent:JSON.parse(text)}
        } catch (e) {
          const code = /^[a-z][a-z0-9_]{1,60}$/.test(e?.code ?? '') ? e.code : 'internal_error'
          const error = {code,message:code.replaceAll('_',' '),retryable:false,details:{}}
          return {isError:true,content:[{type:'text',text:JSON.stringify({error})}],structuredContent:{error}}
        }
      })
    }
    return server
  },{legacy:'stateless',maxRequestBodySize:config.maxBodyBytes,onerror:()=>{ /* no request data in logs */ }}))
}
