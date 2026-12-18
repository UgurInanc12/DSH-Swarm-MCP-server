import test from 'node:test'
import assert from 'node:assert/strict'
import {tokens} from '../src/auth.js'
import {listen} from '../src/http.js'

test('stateless HTTP, scoped tools, credential storage, revocation and host boundaries',async t=>{
  const data = new Map()
  const auth = tokens({
    readRecord:key=>data.get(key),
    modifyRecord:async(key,fn)=>data.set(key,await fn(data.get(key))),
    listRecords:()=>[...data.keys()].map(key=>({key}))
  })
  const {token} = await auth.create({label:'local',scopes:['server:read'],days:1})
  assert(!JSON.stringify([...data]).includes(token.split('_').slice(2).join('_')))
  const c = {host:'127.0.0.1',port:0,path:'/mcp',permissions:{},allowedHosts:[],allowedOrigins:[],
    maxBodyBytes:65536,maxConcurrentRequests:3,shutdownGraceMs:200,rateLimit:{burst:20,requestsPerMinute:120,authFailuresPerMinute:10,concurrentPerToken:2}}
  await assert.rejects(listen({...c,host:'0.0.0.0'},auth,()=>{}))
  const server = await listen(c,auth,async()=>({ok:true}))
  t.after(()=>server.stop())
  const url = 'http://127.0.0.1:'+server.port+'/mcp'
  const call = (headers={},path='',method='tools/list',params={})=>fetch(url+path,{method:'POST',
    headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream',...headers},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})})
  assert.equal((await call({authorization:''})).status,401)
  assert.equal((await call({origin:'https://invalid.example'})).status,403)
  assert.equal((await call({},'?token=x')).status,404)
  const list = await (await call()).text()
  assert.match(list,/dsh_get_status/)
  assert.doesNotMatch(list,/dsh_spawn/)
  assert.match(await (await call({},'','tools/call',{name:'dsh_get_status',arguments:{}})).text(),/structuredContent/)
  await auth.revoke((await auth.list())[0].id)
  assert.equal((await call()).status,401)
})

test('permanent token stays permanent on rotation and revocation still works',async()=>{
  const data = new Map()
  const auth = tokens({
    readRecord:key=>data.get(key),
    modifyRecord:async(key,fn)=>data.set(key,await fn(data.get(key))),
    listRecords:()=>[...data.keys()].map(key=>({key}))
  })
  const {token}=await auth.create({label:'local',scopes:['server:read'],days:null})
  const [first]=await auth.list()
  assert.equal(first.expiresAt,null)
  assert.equal(first.lastUsedAt,null)
  const fresh=await auth.rotate(first.id)
  assert.equal(await auth.authorize('Bearer '+token),undefined)
  await auth.authorize('Bearer '+fresh.token)
  const [next]=await auth.list()
  assert.equal(next.expiresAt,null)
  assert(next.lastUsedAt)
  await auth.revoke(next.id)
  await assert.rejects(auth.removeExpiry(next.id))
})
