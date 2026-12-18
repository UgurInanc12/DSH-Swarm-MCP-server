import { strict as assert } from 'node:assert'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { createServer as createProvider } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '..')
const install = join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness')
const exe = join(install, 'DeepSeek Harness.exe')
const cli = join(install, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js')
assert(existsSync(exe), 'DeepSeek Harness Desktop is required')
const real = process.env.DSH_HOME || join(homedir(), '.dsh')
function snapshot() {
  const files = ['profiles/desktop/cordis.patch.yml', 'profiles/desktop/package.json',
    '.credentials.yaml', 'storages/workspace.json', 'cordis.patch.yml']
  const hash = createHash('sha256')
  for (const file of files) {
    const path = join(real, file)
    if (existsSync(path)) hash.update(file).update(readFileSync(path))
  }
  const sessions = join(real, 'sessions')
  if (existsSync(sessions)) hash.update(String(readdirSync(sessions, { recursive: true }).length))
  return hash.digest('hex')
}
const before = snapshot()
const scratch = mkdtempSync(join(tmpdir(), 'dsh-swarm-test-'))
const home = join(scratch, '.dsh')
const profile = join(home, 'profiles/web')
const env = { HOME: scratch, USERPROFILE: scratch, DSH_HOME: home,
  DSH_PROFILE: 'web', DSH_PROFILE_DIR: profile, DSH_NODE_EXECUTABLE: exe,
  APPDATA: join(scratch, 'Roaming'), LOCALAPPDATA: join(scratch, 'Local'),
  ELECTRON_RUN_AS_NODE: '1', npm_config_offline: 'true' }
for (const name of ['SystemRoot','PATH','PATHEXT','TEMP','TMP','ComSpec','ProgramFiles']) {
  if (process.env[name]) env[name] = process.env[name]
}
const options = { cwd: scratch, windowsHide: true, env }
function manage(command, ...args) {
  const result = spawnSync(exe, [cli, 'plugin', '--profile', 'web', command, ...args],
    { ...options, timeout: 30000 })
  assert.equal(result.status, 0, 'Scratch DSH plugin ' + command + ' failed')
  return JSON.parse(readFileSync(join(profile,'package.json'))).dsh.profile.bundles
}
async function run(port) {
  let observed = false
  const provider = createProvider(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    observed ||= JSON.parse(body).messages.some(m=>m.role==='user' && JSON.stringify(m.content).includes('worker-ping')) && req.url === '/v1/chat/completions'
    res.writeHead(200, {'content-type':'text/event-stream'})
    for (const [delta, finish_reason] of [[{role:'assistant', content:'worker-pong'},null],[{},'stop']]) {
      const event = {id:'chatcmpl-test', object:'chat.completion.chunk', model:'foo',
        created:Math.floor(Date.now()/1000), choices:[{index:0,delta,finish_reason}]}
      res.write('data: '+JSON.stringify(event)+'\n\n')
    }
    res.end('data: [DONE]\n\n')
  }).listen(0,'127.0.0.1')
  await once(provider,'listening')
  const patch = join(scratch, 'test.yml')
  writeFileSync(patch, JSON.stringify([{id:'swarm-mcp-server',config:{enabled:true,autoStart:false,port,
    permissions:{providerManagement:true}}}]))
  const child = spawn(exe, [cli, 'web', '--patch', patch, '--no-open', '--host', '127.0.0.1', '--port', '0'], options)
  let log = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log += chunk })
  try {
    let url
    for (let i=0; i<200 && child.exitCode === null; i++) {
      url = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9._~-]+/)?.[0]
      if (url) break
      await delay(100)
    }
    assert(url, 'Scratch Web launch failed')
    const { origin } = new URL(url)
    const login = await fetch(url, {redirect:'manual',signal:AbortSignal.timeout(5000)})
    const cookie = login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
    assert(cookie, 'No Web session cookie')
    const route = origin + '/api/swarm-mcp-server.'
    async function owner(body) {
      const res = await fetch(route + (body ? 'control' : 'state'), {
        method: body ? 'POST' : 'GET', headers:{cookie,origin,'content-type':'application/json'},
        body: JSON.stringify(body), signal: AbortSignal.timeout(5000)
      })
      assert.equal(res.status,200,body?.action || 'state')
      const json = await res.json()
      assert(json.ok)
      return json.value
    }
    const anon = await fetch(route+'state',{redirect:'manual',signal:AbortSignal.timeout(5000)})
    assert([401,403].includes(anon.status), 'Owner authentication missing')
    await owner()
    let {token} = await owner({action:'createToken',label:'test',scopes:['server:read'],days:1})
    assert(token?.startsWith('dshmcp_'))
    await owner({action:'start'})
    const endpoint = 'http://127.0.0.1:' + port + '/mcp'
    const post = (auth, method="tools/list", params={}) => fetch(endpoint, {method:'POST',signal:AbortSignal.timeout(5000),
      headers:{accept:'application/json, text/event-stream','content-type':'application/json',
        ...(auth ? {authorization:'Bearer '+token} : {})},
      body: JSON.stringify({jsonrpc:'2.0',id:1,method,params})})
    assert.equal((await post(false)).status,401)
    const res = await post(true)
    assert.equal(res.status,200)
    const response = await res.text()
    const json = JSON.parse(response.startsWith('{') ? response : response.match(/^data: *(.*)$/m)?.[1])
    assert.equal(json.result?.tools?.length,3)
    async function call(name,args={}) {
      const response = await post(true,'tools/call',{name,arguments:args})
      const text = await response.text()
      const rpc = JSON.parse(text.startsWith('{') ? text : text.match(/^data: *(.*)$/m)?.[1])
      assert(rpc.result && !rpc.result.isError,name + ': ' + (rpc.result?.structuredContent?.error?.code ?? rpc.error?.code))
      return rpc.result.structuredContent
    }
    await call('dsh_get_status')
    const [client] = (await owner()).tokens
    assert(client.lastUsedAt && client.expiresAt > Date.now())
    await owner({action:'removeExpiry',id:client.id})
    assert.equal((await owner()).tokens[0].expiresAt,null)
    await call('dsh_get_status')
    console.log('PASS client activity and non-expiring credential with unchanged token')
    token = (await owner({action:'createToken',label:'test2',days:1,
      scopes:['workers:control','workers:read','providers:manage']})).token

    const route_id = 'scratch-provider'
    const profile = {api:'openai-completions',baseURL:'http://127.0.0.1:'+provider.address().port+'/v1',
      models:[{id:'foo',name:'Foo',contextWindow:32000}],apiKeyEnv:'DSH_SWARM_SCRATCH_PROVIDER_API_KEY'}
    const added = await call('dsh_add_provider',{route_id,profile,api_key:'dummy'})
    await call('dsh_update_provider',{route_id,profile:{...profile,displayName:'Scratch'},expected_revision:added.revision})
    const {worker,policy} = await call('dsh_spawn',{cwd:mkdtempSync(join(scratch,'workspace-')),create_project:true,provider:route_id,model:'foo'})
    assert.match(worker.session_id,/^session-[a-f0-9-]{36}$/)
    assert(worker.project_id)
    assert.equal(policy.subagents,'deny')
    assert.equal(policy.team_effective,false)
    assert.equal(policy.permission_preset,'workspace-write')
    assert.equal(policy.approval_policy,'never')
    assert.deepEqual(policy.delegation_tools_visible,[])
    assert(policy.enforcement.includes('verified'))
    const worker_id = worker.worker_id
    const {run_id} = await call('dsh_send_message',{worker_id,message:'worker-ping'})
    assert.ok(run_id)
    const result = await call('dsh_result',{worker_id,run_id,wait:true,timeout_ms:4000})
    assert.equal(result.status,'completed')
    assert(observed)
    assert.equal(result.final_text,'worker-pong')
    assert((await call('dsh_close',{worker_id})).closed)
    console.log('PASS native DSH worker → local stub provider → MCP result and close')
    const removed = await call('dsh_remove_provider',{route_id,delete_credential:true})
    assert.equal(removed.credential?.deleted,true)
    assert(!JSON.stringify(await owner()).includes(token))
    await owner({action:'stop'})
    console.log('PASS owner controls, auth rejection, 3 scoped tools, status, provider lifecycle, idle worker, masked state, stop')
  } finally {
    provider.close()
    provider.closeAllConnections()
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child,'close')
      child.kill()
      await closed
    }
  }
}

try {
  assert(manage('add','link:'+root,'--offline').includes('dsh-swarm-mcp-server'))
  const reservation = createServer().listen(0,'127.0.0.1')
  await once(reservation,'listening')
  const { port } = reservation.address()
  reservation.close()
  await once(reservation,'close')
  assert(port > 1024 && port !== 8765)
  await run(port)
  assert(!manage('remove','dsh-swarm-mcp-server').includes('dsh-swarm-mcp-server'))
  console.log('PASS scratch bundle add/remove')
} finally {
  rmSync(scratch, { recursive:true, force:true, maxRetries:5 })
  assert(snapshot()===before,'Real DSH profile changed during test')
}
