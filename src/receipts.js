import {createHash,randomUUID} from 'node:crypto'
import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fail} from './worker-native.js'

function digest(value) {
  const json=JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v)
  return createHash('sha256').update(json).digest('hex')
}

// Persist only accepted identifiers. A crash between admission and completion
// leaves an uncertain operation that must never be relaunched automatically.
export function receipts(home) {
  const dir=join(home,'swarm-mcp')
  const file=join(dir,'receipts.json')
  const active=new Map()
  let rows=new Map()
  try {
    const data=JSON.parse(readFileSync(file,'utf8'))
    if (data.schemaVersion!==1 || !Array.isArray(data.rows)) fail('invalid_state')
    rows=new Map(data.rows)
  } catch(error) {
    if(error.code!=='ENOENT') throw error
  }
  function save() {
    mkdirSync(dir,{recursive:true})
    const tmp=join(dir,randomUUID()+'.tmp')
    writeFileSync(tmp,JSON.stringify({schemaVersion:1,rows:[...rows]}),{flag:'wx',mode:0o600})
    renameSync(tmp,file)
  }
  return async (name,a,g,invoke)=>{
    if(a.idempotency_key===undefined) return invoke()
    if(!a.idempotency_key.length || a.idempotency_key.length>128) fail('invalid_arguments')
    const key=digest([g.id,a.idempotency_key])
    const hash=digest([name,a])
    for(const [k,v] of rows) if(v.until<Date.now() && !active.has(k)) rows.delete(k)
    const previous=rows.get(key)
    if(previous) {
      if(previous.hash!==hash) fail('idempotency_conflict')
      if(active.has(key)) return active.get(key)
      if(!previous.receipt) fail('operation_uncertain')
      return previous.receipt
    }
    if(rows.size>=4096) fail('retention_limit')
    const row={hash,until:Date.now()+86400000}
    rows.set(key,row)
    save()
    const promise=Promise.resolve().then(invoke).then(result=>{
      const receipt={replayed:true}
      for(const field of ['worker_id','session_id','request_id','run_id','batch_id','status','pending','closed','cancelled','revision','changed','removed']) {
        if(typeof result[field]==='string' || typeof result[field]==='boolean') receipt[field]=result[field]
      }
      if(result.worker) receipt.worker={worker_id:result.worker.worker_id,session_id:result.worker.session_id}
      if(result.run) receipt.run={run_id:result.run.run_id}
      if(result.project) receipt.project={project_id:result.project.project_id}
      row.receipt=receipt
      save()
      return result
    }).finally(()=>active.delete(key))
    active.set(key,promise)
    return promise
  }
}
