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
  let observed = false, imagesObserved = 0
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const provider = createProvider(async (req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(req.headers.authorization === 'Bearer dummy' ? 200 : 401, {'content-type':'application/json'})
      res.end(JSON.stringify({data:[{id:'foo'},{id:'extra'}]}))
      return
    }
    let body = ''
    for await (const chunk of req) body += chunk
    const messages = JSON.parse(body).messages ?? []
    const lastUser = messages.findLast(m => m.role === 'user' && /worker-question-|worker-ping|personal-ping/.test(JSON.stringify(m.content)))
    imagesObserved = Math.max(imagesObserved, (JSON.stringify(messages).match(/data:image/g) ?? []).length)
    const userText = typeof lastUser?.content === 'string' ? lastUser.content : JSON.stringify(lastUser?.content ?? '')
    observed ||= userText.includes('worker-ping') && req.url === '/v1/chat/completions'
    res.writeHead(200, {'content-type':'text/event-stream'})
    let chunks = [[{role:'assistant', content:'worker-pong'},null],[{},'stop']]
    const cycle = userText.match(/worker-question-(\d+)/)?.[1]
    if (cycle !== undefined) {
      const callId = 'call_question_' + cycle
      const tool = messages.findLast(m => m.role === 'tool' && m.tool_call_id === callId)
      if (!tool) {
        const questions = [
          {id:'cycle-'+cycle, question:'Cycle '+cycle+' path?', header:'Path',
            options:[{label:'Left-'+cycle},{label:'Right-'+cycle}]},
          {id:'confirm-'+cycle, question:'Confirm cycle '+cycle+'?', header:'Confirm',
            options:[{label:'Yes-'+cycle},{label:'No-'+cycle}]}
        ]
        chunks = [
          [{role:'assistant', content:null, tool_calls:[{index:0, id:callId, type:'function',
            function:{name:'ask_user_question', arguments:JSON.stringify({questions})}}]}, null],
          [{}, 'tool_calls']
        ]
      } else {
        const answer = typeof tool.content === 'string' ? tool.content : JSON.stringify(tool.content)
        chunks = [[{role:'assistant', content:'answers:'+cycle+':'+answer}, null],[{}, 'stop']]
      }
    }
    for (const [delta, finish_reason] of chunks) {
      const event = {id:'chatcmpl-test', object:'chat.completion.chunk', model:'foo',
        created:Math.floor(Date.now()/1000), choices:[{index:0,delta,finish_reason}]}
      res.write('data: '+JSON.stringify(event)+'\n\n')
    }
    res.end('data: [DONE]\n\n')
  }).listen(0,'127.0.0.1')
  await once(provider,'listening')
  const patch = join(profile,'cordis.patch.yml')
  const fixture = mkdtempSync(join(scratch,'fixture-'))
  writeFileSync(join(fixture,'package.json'),JSON.stringify({name:'dsh-chat-test-fixture',version:'0.0.1',
    type:'module',main:'./index.js',engines:{dsh:'^0.3.0-rc.4'},dsh:{manifestVersion:1,bundle:{patch:'./cordis.patch.yml'}}}))
  writeFileSync(join(fixture,'cordis.patch.yml'),'- insert:\n    - id: chat-test-fixture\n      name: dsh-chat-test-fixture\n')
  writeFileSync(join(fixture,'index.js'), `
    export const inject = ['connection','sessionController','agents','typertGateway']
    export function apply(ctx) {
      ctx.connection.fetch.register({
        path:'/api/test-personal-chat', methods:['POST'], requestBody:'buffered',
        async fetch() {
          const {sessionId} = await ctx.sessionController.create({cwd:process.cwd()})
          await ctx.agents.get(sessionId).model.select({provider:'scratch-provider',model:'foo'})
          return Response.json({sessionId})
        }
      })
      ctx.connection.fetch.register({
        path:'/api/test-pending-events', methods:['GET'],
        async fetch() { return Response.json({events:ctx.typertGateway.getPendingRemoteEvents()}) }
      })
    }
  `)
  manage('add','link:'+fixture,'--offline')
  writeFileSync(patch, JSON.stringify([{id:'swarm-mcp-server',config:{enabled:true,autoStart:false,port,rateLimit:{burst:1000},
    permissions:{providerManagement:true,projectDeletion:true,existingConversations:true,harnessSettings:true,settingsWrite:true}}}]))
  const child = spawn(exe, [cli, 'web', '--no-open', '--host', '127.0.0.1', '--port', '0'], options)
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
      const response = await post(true,'tools/call',{name,arguments:args}).catch(error=>{throw new Error(name+' '+error.cause?.code)})
      assert.equal(response.status,200,name)
      const text = await response.text()
      const rpc = JSON.parse(text.startsWith('{') ? text : text.match(/^data: *(.*)$/m)?.[1])
      assert(rpc.result && !rpc.result.isError,name + ': ' + (rpc.result?.structuredContent?.error?.code ?? rpc.error?.code))
      return rpc.result.structuredContent
    }
    await call('dsh_get_status')
    const [client] = (await owner()).tokens
    assert(client.lastUsedAt && client.expiresAt > Date.now())
    await owner({action:'setScopes',id:client.id,scopes:['server:read','harness:read']})
    assert((await call('dsh_describe_harness_settings')).sections.some(s=>s.namespace==='agent-loop'))
    await owner({action:'removeExpiry',id:client.id})
    assert.equal((await owner()).tokens[0].expiresAt,null)
    await call('dsh_get_status')
    console.log('PASS client activity and non-expiring credential with unchanged token')
    token = (await owner({action:'createToken',label:'test2',days:1,
      scopes:['filesystem:read','settings:read','settings:manage','workers:control','workers:read','providers:read','providers:manage','projects:delete','conversations:read',
        'conversations:control','harness:read','harness:manage']})).token

    const namespace = 'agent-loop'
    const describe = () => call('dsh_describe_harness_settings', {namespace})
    const initial = await describe()
    const value = initial.values.maxParallelToolCalls + 1
    const change = await call('dsh_update_harness_settings', {namespace, expected_revision:initial.revision,
      operations:[{op:'set',path:['maxParallelToolCalls'],value}]})
    assert.equal((await describe()).values.maxParallelToolCalls,value)
    await call('dsh_update_harness_settings', {namespace, expected_revision:change.revision,
      operations:[{op:'unset',path:['maxParallelToolCalls']}]})
    assert.deepEqual((await describe()).values,initial.values)
    console.log('PASS native settings read, set and reset')
    const limitedToken = token
    token = (await owner({action:'createToken',label:'default-client'})).token
    assert.equal((await call('dsh_get_capabilities')).tools.length,40)
    token = limitedToken
    console.log('PASS new token has all 40 tools')
    const route_id = 'scratch-provider'
    const profile = {api:'openai-completions',baseURL:'http://127.0.0.1:'+provider.address().port+'/v1',
      models:[{id:'foo',name:'Foo',contextWindow:32000,input:['text','image']}],apiKeyEnv:'DSH_SWARM_SCRATCH_PROVIDER_API_KEY'}
    const added = await call('dsh_add_provider',{route_id,profile,api_key:'dummy'})
    const discover = () => call('dsh_list_models',{provider:route_id,refresh:true})
    assert.deepEqual((await discover()).models.map(m=>m.id),['foo','extra'])
    const cycle = await call('dsh_remove_provider',{route_id,restore_after_remove:true,expected_revision:added.revision})
    assert(cycle.removed && cycle.restored)
    assert.equal((await discover()).models.length,2)
    console.log('PASS authenticated discovery before and after route recreation')
    await call('dsh_update_provider',{route_id,profile:{...profile,displayName:'Scratch'},expected_revision:cycle.revision})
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
    const imagePath = join(worker.cwd,'sample.png')
    writeFileSync(imagePath,Buffer.from(png.split(',')[1],'base64'))
    const {run_id} = await call('dsh_send_message',{worker_id,message:'worker-ping',images:[png,'sample.png']})
    rmSync(imagePath)
    assert.ok(run_id)
    const result = await call('dsh_result',{worker_id,run_id,wait:true,timeout_ms:4000})
    assert.equal(result.status,'completed')
    assert(observed)
    assert(imagesObserved>=2, 'two native images reach model')
    imagesObserved=0
    assert.equal(result.final_text,'worker-pong')
    const waitFor = async (read, accept, label) => {
      for (let i = 0; i < 200; i++) {
        const value = await read()
        if (accept(value)) return value
        await delay(25)
      }
      assert.fail(label)
    }
    const workerState = async () => (await call('dsh_status', {worker_id})).workers.find(w => w.worker_id === worker_id)
    const pendingQuestions = async () => (await call('dsh_list_requests',
      {worker_id, kind:'question', status:['pending']})).requests
    const pendingRemoteEvents = async () => {
      const response = await fetch(origin + '/api/test-pending-events',
        {headers:{cookie, origin}, signal:AbortSignal.timeout(5000)})
      assert.equal(response.status, 200, 'fixture pending remote events')
      return (await response.json()).events
    }
    const questionEvent = events => events.filter(e => e.event === 'user-questions/request')
    const grace = async questionGraceMs => {
      await call('dsh_update_settings',{patch:{interaction:{questionGraceMs}}})
      await waitFor(async () => (await call('dsh_get_settings')).settings.interaction,
        x=>x.questionGraceMs===questionGraceMs && x.answerTimeoutMs===600000,'grace persisted')
    }
    await grace(15000)
    for (let i = 1; i <= 20; i++) {
      if (i===2) await grace(250)
      if (i===3) await grace(0)
      const marker = 'worker-question-' + i
      const sent = await call('dsh_send_message', {worker_id, message:marker})
      assert(sent.accepted && sent.run_id)
      const requests = await waitFor(pendingQuestions, rows => rows.length === 1, marker + ' pending')
      const [request] = requests
      assert.equal(request.kind, 'question')
      assert.equal(request.status, 'pending')
      assert.equal(request.payload.answerable, true)
      assert.deepEqual(request.payload.questions.map(q => q.id), ['cycle-'+i, 'confirm-'+i])
      const state = await waitFor(workerState,
        w => w?.status === 'needs_input' && w.pending_request_count === 1, marker + ' needs_input')
      assert.deepEqual(state.pending_input, ['question'])
      assert.equal(state.pending_requests[0].request_id,request.request_id)
      if (i===20) {
        const queued = await call('dsh_send_message',{worker_id,message:'worker-ping followup'})
        assert.notEqual(queued.run_id,sent.run_id)
        assert.equal((await workerState()).queue_count,1)
      }
      const blocked = await call('dsh_wait',{worker_id,stop_on_input:true,timeout_ms:2000})
      assert.equal(blocked.status,'needs_input')
      assert.equal(blocked.targets[0].status,'needs_input')
      assert.equal(blocked.targets[0].run_id,sent.run_id)
      assert((await call('dsh_list_workers',{status:'needs_input'})).workers.some(w=>w.worker_id===worker_id))
      if (i===1) assert.equal(questionEvent(await pendingRemoteEvents()).length,0)
      else await waitFor(pendingRemoteEvents, events => questionEvent(events).length === 1, marker+' UI fallback')
      const answers = request.payload.questions.map(q => ({id:q.id, selected:[q.options[0].label]}))
      if (i===1) answers[1] = {id:'confirm-1',selected:[],custom:'Explicit value'}
      const receipt = await call('dsh_answer_request',
        {request_id:request.request_id, answers, idempotency_key:'scratch-question-'+i})
      assert.equal(receipt.status, 'answered')
      assert.equal(receipt.settled_by, 'mcp')
      assert.deepEqual(receipt.answers, answers)

      const completed = await call('dsh_result', {worker_id, run_id:sent.run_id, wait:true, timeout_ms:4000})
      assert.equal(completed.status, 'completed')
      for (const answer of answers) {
        assert(completed.final_text.startsWith('answers:'+i+':'), marker + ' continuation')
        assert(completed.final_text.includes(answer.id) && completed.final_text.includes(answer.custom ?? answer.selected[0]),
          marker + ' tool result carried answer')
      }
      const idle = await waitFor(workerState,
        w => w?.status === 'idle' && w.pending_request_count === 0, marker + ' continuation status')
      assert.deepEqual(idle.pending_input, [])
      assert.equal((await call('dsh_list_requests',{worker_id,status:['answered']})).requests
        .find(r=>r.request_id===request.request_id)?.payload.answerable,false)
      assert.equal((await pendingQuestions()).length, 0, marker + ' ledger cleared')
      await waitFor(pendingRemoteEvents, events => questionEvent(events).length === 0, marker + ' ghost remote event')
    }
    console.log('PASS 20 real-gateway ask_user_question cycles: needs_input, two-question MCP answer, continuation, no ghost')
    assert((await call('dsh_close',{worker_id})).closed)
    console.log('PASS native DSH worker → local stub provider → MCP result and close')
    imagesObserved=0
    const batch = await call('dsh_batch',{cwd:worker.cwd,wait:true,timeout_ms:10000,
      tasks:[{id:'proof',provider:route_id,model:'foo',prompt:'batch image check',images:[png]}]})
    assert.equal(batch.status,'completed')
    assert.equal(imagesObserved,1)
    await call('dsh_close',{worker_id:batch.tasks[0].worker_id})
    imagesObserved=0
    console.log('PASS batch spawn with native image')
    const seeded = await fetch(origin+'/api/test-personal-chat',{method:'POST',headers:{cookie,origin}})
    assert.equal(seeded.status,200)
    const {sessionId:session_id} = await seeded.json()
    const chat = () => call('dsh_get_session',{session_id})
    await call('dsh_rename_conversation',{session_id,title:'Personal'})
    assert.equal((await chat()).title,'Personal')
    assert((await call('dsh_prompt_conversation',{session_id,message:'personal-ping',images:[png]})).accepted)
    for (let i=0; i<40; i++) {
      await delay(100)
      if ((await call('dsh_get_history',{session_id})).events.some(e=>e.text==='worker-pong')) break
    }
    const history = (await call('dsh_get_history',{session_id})).events
    assert(imagesObserved>=1)
    assert(history.some(e=>e.text==='personal-ping') && history.some(e=>e.text==='worker-pong'))
    for (let i=0; i<40 && (await chat()).running; i++) await delay(100)
    for (const archived of [true,false]) {
      await call('dsh_archive_conversation',{session_id,archived})
      assert.equal((await chat()).status,archived?'archived':'idle')
    }
    console.log('PASS native user conversation rename, prompt, history, archive and restore')
    const personal = (await call('dsh_list_sessions',{scope:'all',query:'Personal'})).sessions
    assert(personal.some(s=>!s.managed && s.session_id===session_id))
    const sessions = (await call('dsh_list_sessions',{scope:'all'})).sessions
    assert(sessions.some(s=>s.managed && s.session_id===worker.session_id))
    const project_id = worker.project_id
    assert((await call('dsh_delete_project',{project_id})).removed)
    assert(!(await call('dsh_list_projects')).projects.some(p=>p.project_id===project_id))
    assert(existsSync(worker.cwd))
    assert((await call('dsh_get_history',{worker_id})).events.length)
    console.log('PASS workspace removed, directory and history retained')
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
