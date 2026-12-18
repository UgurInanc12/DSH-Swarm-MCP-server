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
test('40 unique tools, operator cannot enable team or provider writes',()=>{
  assert.equal(new Set(names).size,40)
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

test('native administration needs both explicit scopes and enabled features', () => {
  const grant = { scopes: ['projects:delete','conversations:read','conversations:control','harness:read','harness:manage'] }
  const enabled = { projectDeletion:true, existingConversations:true, harnessSettings:true, settingsWrite:true }
  for (const name of ['dsh_delete_project','dsh_rename_conversation','dsh_archive_conversation',
    'dsh_prompt_conversation','dsh_describe_harness_settings','dsh_update_harness_settings']) {
    assert(!allowed(name,grant,{}))
    assert(!allowed(name,{scopes:['workers:control','settings:manage']},enabled))
    assert(allowed(name,grant,enabled))
  }
  assert(!allowed('dsh_update_harness_settings',grant,{harnessSettings:true}))
  assert(!allowed('dsh_prompt_conversation',{scopes:['conversations:control']},enabled))
})

test('native settings reject secret fields, injection, protected namespaces and stale writes', async () => {
  const {harness} = await import('../src/harness.js')
  const schema = {uid:1,refs:{1:{dict:{theme:2,pass:2,apiKeyEnv:2}},2:{type:'string'}}}
  const row = {ns:'ui-theme',schema,revision:1,value:{theme:'dark',pass:'hidden',apiKeyEnv:'hidden'},
    secrets:[{path:['pass']}]}
  const ctx = {settings:{describe:()=>[row,{...row,ns:'mcp-manager'}],mutate:()=>assert.fail()}}
  const namespace = row.ns
  const read = namespace => harness(ctx,'dsh_describe_harness_settings',{namespace})
  assert.deepEqual((await read(namespace)).values,{theme:'dark'})
  await assert.rejects(read('mcp-manager'),{code:'settings_protected'})
  const write = (path,value,expected_revision=1) => harness(ctx,'dsh_update_harness_settings',
    {namespace,expected_revision,operations:[{op:'set',path,value}]})
  await assert.rejects(write(['theme'],'light',0),{code:'revision_conflict'})
  for (const path of [['pass'],['apiKeyEnv'],['theme','__proto__']]) {
    await assert.rejects(write(path,'new'),{code:'invalid_arguments'})
  }
  await assert.rejects(write(['theme'],{password:'hidden'}),{code:'invalid_arguments'})
})
