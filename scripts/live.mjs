import {client} from '../bin/dsh-swarm-stdio.mjs'
import {join} from 'node:path'
import {existsSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const send=client()
let id=0
async function call(name,args={}) {
  const [reply]=await send({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name,arguments:args}})
  if(!reply?.result || reply.result.isError) throw Error(name+' '+(reply?.result?.structuredContent?.error?.code??reply?.error?.code))
  return reply.result.structuredContent
}
const {providers}=await call('dsh_list_providers')
console.log('Providers:',providers.map(p=>p.id))
const {models,failures}=await call('dsh_list_models')
const flash=models.filter(m=>/flash/i.test(m.id)&&/deepseek/i.test(m.provider+' '+m.id))
console.log('Flash:',flash.map(m=>[m.provider,m.id,m.reasoning?.efforts?.map(e=>e.id)]),failures)
if (process.argv.includes('--game')) {
  const cwd=join(import.meta.dirname,'../test/playground')
  mkdirSync(cwd,{recursive:true})
  const target=join(cwd,'index.html')
  assert(!existsSync(target),'Game already exists')
  const m=flash.find(m=>m.provider===process.env.SWARM_PROVIDER && m.id===process.env.SWARM_MODEL)
  assert(m,'Choose an available Flash route')
  const effort=process.env.SWARM_EFFORT
  if(effort) assert(m.reasoning.efforts.some(e=>e.id===effort))
  const {worker}=await call('dsh_spawn',{cwd,create_project:true,provider:m.provider,model:m.id,
    reasoning_effort:effort,name:'Block garden smoke',subagents:'deny',team_mode:'deny'})
  assert.equal(worker.policy.team_effective,false)
  assert.equal(worker.policy.subagents,'deny')
  console.log(worker.worker_id,worker.model)
  const args={worker_id:worker.worker_id}
  await call('dsh_send_message',{...args,message:'Create only index.html in your current directory. Make a tiny original offline browser game called Glow Garden: move a basket with arrow keys to catch falling colored blocks, score, 3 lives and restart. Inline CSS and JS, no external assets, no dependencies, no other files or agents. Keep it under 80 lines. Reply briefly.'})
  process.exitCode=1
  for(let i=0;i<8;i++){
    const r=await call('dsh_result',{...args,wait:true,timeout_ms:20000})
    if(!r.pending) {
      console.log('Finished',r.status??r.run?.status,'File exists',existsSync(target))
      assert.equal(r.status,'completed')
      assert(existsSync(target))
      process.exitCode=0; break
    }
  }
  assert(existsSync(target))
}
