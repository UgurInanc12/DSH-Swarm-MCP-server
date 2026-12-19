import {receipts} from './src/receipts.js'
import {settings,update} from './src/settings.js'
import {files} from './src/files.js'
import {createRequests} from './src/requests.js'
import {registerControl} from './src/control.js'
import {tokens} from './src/auth.js'
import {listen} from './src/http.js'
import {allowed,names} from './src/mcp.js'
export {Config} from './src/config.js'

export const inject = ['credentials','settings','llm','profileContext']
const version = '0.2.0'
const protocols = ['2026-07-28','2025-11-25']
const fail = code => {throw Object.assign(Error(code),{code})}

export function apply(ctx,raw) {
  const config = new Proxy(raw,{get(target,key) {
    const value = target[key]
    return typeof value?.get === 'function' ? value.get() : value
  }})
  const auth = tokens(ctx.credentials)
  const once = receipts(ctx.profileContext.home)
  const logs = []
  function record(event,owner) {
    logs.push({time:new Date().toISOString(),event,owner})
    if (logs.length > 200) logs.shift()
  }
  let live,endpoint,started,status='stopped',workers,requests,disposed=false
  let queue = Promise.resolve()
  const serial = fn => {
    queue = queue.then(fn,fn)
    return queue
  }
  const state = async()=>({status:config.enabled ? status : 'disabled',endpoint,tokens:await auth.list()})
  async function stop() {
    status='stopping'
    await live?.stop()
    live=endpoint=undefined
    status='stopped'
    record('stopped')
  }
  async function start() {
    if (disposed || !config.enabled) fail('disabled')
    if (live) return
    if (!(await auth.list()).length) fail('token_required')
    status='starting'
    try {
      const snapshot = Object.fromEntries(Object.keys(raw).map(k=>[k,config[k]]))
      // Re-evaluate owner switches for each MCP tools/list and tools/call.
      Object.defineProperty(snapshot,'permissions',{get:()=>config.permissions})
      live = await listen(snapshot,auth,dispatch)
      started = new Date()
      const host = config.host.includes(':') ? '['+config.host+']' : config.host
      endpoint = (config.tls?'https':'http')+'://'+host+':'+live.port+config.path
      status='running'
      record('running')
    } catch (error) {
      status='error'
      record(error.code==='EADDRINUSE'?'port_in_use':'start_failed')
      throw error
    }
  }
  async function control(a) {
    if (a.action==='createToken') return auth.create(a)
    if (a.action==='setScopes') return auth.changeGrant(a.id,a.scopes)
    if (a.action==='removeExpiry') return auth.removeExpiry(a.id)
    if (a.action==='revokeToken') return auth.revoke(a.id)
    if (a.action==='regenerateToken') return auth.rotate(a.id)
    return serial(async()=>{
      if (a.action!=='start') await stop()
      if (a.action!=='stop') await start()
      return state()
    })
  }
  async function dispatch(name,a,g) {
    const p=config.permissions
    if (!config.enabled || !allowed(name,g,p,a)) fail('forbidden')
    record(name,g.id)
    return once(name,a,g,()=>execute(name,a,g,p))
  }
  async function execute(name,a,g,p) {
    if (name==='dsh_get_status') {
      const n=(await auth.list()).length
      const rows=workers?.entries().filter(w=>w.owner===g.id || g.scopes.includes('workers:admin')).map(w=>w.summary) ?? []
      return {ok:status==='running',phase:status,server:{endpoint,host:config.host,port:live?.port,
        allow_lan:config.allowLan,started_at:started,uptime_seconds:Math.floor((Date.now()-started)/1000),
        plugin_version:version,mcp_versions:protocols},counts:{workers_tracked:rows.length,
        workers_running:rows.filter(w=>w.status==='running').length},auth:{required:true,token_configured:n>0,token_count:n}}
    }
    if (name==='dsh_get_capabilities') return {api_version:'2026-12-18.2',plugin_version:version,
      dsh_version:'0.3.0-rc.4',mcp_versions:protocols,capabilities:{workers:!!workers},
      permissions:{scopes:g.scopes,features:p},limits:{max_concurrent_workers:config.maxConcurrentWorkers,
        max_wait_ms:config.wait.maxMs,max_batch_tasks:50,max_history_events:200,max_artifact_bytes:2097152},
      tools:names.filter(n=>allowed(n,g,p))}
    if (name==='dsh_get_logs') return {entries:logs.filter(l=>!l.owner || l.owner===g.id).map(({time,event})=>({time,event})).slice(-(a.limit??50))}
    if (name.endsWith('_harness_settings')) return (await import('./src/harness.js')).harness(ctx,name,a)
    if (name==='dsh_get_settings') return settings(config)
    if (name==='dsh_update_settings') return update(ctx,config,a)
    if (/^dsh_(add|update|remove)_provider$/.test(name)) return (await import('./src/providers.js')).provider(ctx,name,a)
    if (!workers) fail('workers_unavailable')
    if (name==='dsh_list_requests'||name==='dsh_answer_request') return requests(name,a,g)
    if (name==='dsh_get_changes'||name==='dsh_get_artifacts') return files(workers.lookup(a,g),a,name==='dsh_get_artifacts')
    return workers(name,a,g)
  }
  ctx.inject(['agents','agentPresets','agentTeams','tools','workspaceRegistry','workspaceController',
    'permissionPresets','approval','llm','sessionQuery','profileContext','agentDefaultModel'],scope=>{
    scope.effect(async()=>{
      const {createWorkers}=await import('./src/workers.js')
      const instance=createWorkers(scope,config)
      requests=createRequests(scope,config,instance, id => live ? auth.canAnswerQuestions(id) : false); workers=instance
      return async()=>{
        if (workers===instance) workers=undefined
        await instance.dispose()
      }
    })
  })
  registerControl(ctx,{state,logs:()=>logs,control})
  let previousBinding
  ctx.effect(()=>{
    const enabled=config.enabled, auto=config.autoStart
    // Loader reconciliation may notify unchanged structured settings during a worker edit.
    const binding=JSON.stringify([enabled,auto,config.host,config.port,config.path,config.allowLan,
      config.tls,config.allowedHosts,config.allowedOrigins,config.rateLimit,config.maxBodyBytes,
      config.maxConcurrentRequests,config.shutdownGraceMs])
    if (binding===previousBinding) return
    previousBinding=binding
    serial(async()=>{
      if (live) await stop()
      if (enabled && auto) await start()
    }).catch(error=>record('configuration_failed'))
  })
  ctx.effect(()=>async()=>{
    disposed=true
    await serial(stop)
  })
}
