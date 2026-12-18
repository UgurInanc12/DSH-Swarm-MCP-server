import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {receipts} from '../src/receipts.js'
import {allowed,names} from '../src/mcp.js'
import {files} from '../src/files.js'

test('concurrent retries, conflict, token isolation and durable minimal receipts', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'swarm-receipts-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const once=receipts(dir)
  let calls=0
  const invoke=async()=>({run_id:String(++calls),final_text:'private'})
  const a={message:'private',idempotency_key:'private'}
  const send=(fn,id='a',args=a)=>fn('dsh_send_message',args,{id},invoke)
  await Promise.all([send(once),send(once)])
  assert.equal(calls,1)
  await assert.rejects(send(once,'a',{...a,message:'different'}),{code:'idempotency_conflict'})
  assert.equal((await send(once,'b')).run_id,'2')
  assert.equal((await send(receipts(dir))).run_id,'1')
  assert(!readFileSync(join(dir,'swarm-mcp','receipts.json'),'utf8').includes('private'))
})
test('34 unique tools, operator cannot enable team or provider writes',()=>{
  assert.equal(new Set(names).size,34)
  const g={id:'a',scopes:['workers:control','providers:read']}
  assert(!allowed('dsh_batch',g,{teamMode:true},{tasks:[{team_mode:'allow'}]}))
  assert(!allowed('dsh_add_provider',g,{providerManagement:true}))
})
test('presented artifacts never traverse workspace',async()=>{
  const w={summary:{cwd:process.cwd()},events:[{type:'deliverables/presented',data:{files:[
    {path:join(process.cwd(),'README.md')},{path:join(process.cwd(),'..','another.txt')}]}}]}
  const r=await files(w,{include_content:true,max_bytes:1024},true)
  assert.equal(r.artifacts.length,1)
  assert(r.artifacts[0].truncated)
})
