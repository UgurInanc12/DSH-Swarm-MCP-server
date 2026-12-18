import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {open,realpath} from 'node:fs/promises'
import path from 'node:path'

const run = promisify(execFile)
const fail = code => {throw Object.assign(Error(code),{code})}
async function git(cwd,...args) {
  const {stdout} = await run('git',['--no-optional-locks','--literal-pathspecs','-c','core.fsmonitor=false',...args],
    {cwd,windowsHide:true,timeout:5000,maxBuffer:2097152,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}})
  return stdout
}
export async function baseline(cwd) {
  if (!cwd) return null
  try {
    const head=(await git(cwd,'rev-parse','HEAD')).trim()
    const dirty=!!await git(cwd,'status','--porcelain','--','.')
    return {head,dirty}
  } catch (error) { return null } // A working directory need not be a Git checkout.
}
const blocked = file => /(^|[\\/])(\.git|\.env(?:\..*)?|\.dsh|\.codex|\.ssh|\.credentials.*|.*\.(pem|key|pfx))([\\/]|$)/i.test(file)
export async function files(w,a,artifacts) {
  if (!w.summary.cwd) fail('workspace_required')
  const cwd=await realpath(w.summary.cwd)
  if (cwd!==w.summary.cwd || blocked(cwd)) fail('forbidden')
  let budget=a.max_bytes??(artifacts?262144:100000)
  const limit=a.max_files??(artifacts?20:50)
  const entries=[]
  const session=w.handle?.agent.session
  if (artifacts) {
    const events=session ? await session.readEvents(session.inheritedEventCount??0) : w.events??[]
    const seen=new Set()
    for (const e of events.slice().reverse()) {
      if (e.type!=='deliverables/presented') continue
      for (const f of e.data.files??[]) {
        if (entries.length>=limit) break
        if (!path.isAbsolute(f.path) || blocked(f.path)) continue
        const canonical=await realpath(f.path).catch(()=>null)
        if (!canonical || seen.has(canonical) || blocked(canonical)) continue
        const rel=path.relative(cwd,canonical)
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.includes(':')) continue
        seen.add(canonical)
        const fd=await open(canonical,'r')
        try {
          const info=await fd.stat()
          if (!info.isFile() || info.nlink!==1 || await realpath(canonical)!==canonical) continue
          const row={path:rel,kind:'file',exists:true,size_bytes:info.size,description:f.description??null}
          if (a.include_content && budget) {
            const buf=Buffer.alloc(Math.min(budget,info.size))
            const {bytesRead}=await fd.read(buf)
            if (!buf.includes(0)) {
              row.content=buf.toString('utf8',0,bytesRead)
              row.truncated=bytesRead<info.size
              budget-=bytesRead
            }
          }
          entries.push(row)
        } finally {await fd.close()}
      }
    }
    if (!a.include_changed) return {artifacts:entries}
  }
  if (!w.baseline) fail('not_git_repository')
  const opts=['diff','--no-ext-diff','--no-textconv','--no-renames','--relative']
  const changes=(await git(cwd,...opts,'--name-status','-z',w.baseline.head,'--','.')).split('\0')
  const rows=[]
  for(let i=0;i<changes.length-1;i+=2) rows.push([changes[i],changes[i+1]])
  for(const file of (await git(cwd,'ls-files','--others','--exclude-standard','-z','--','.')).split('\0')) {
    if (file) rows.push(['?',file])
  }
  for(const [code,file] of rows) {
    if (entries.length>=limit) break
    if (blocked(file) || !file.startsWith(a.path_prefix??'')) continue
    if (artifacts) {
      entries.push({path:file,kind:'file',exists:code!=='D',description:'changed file (not presented)'})
      continue
    }
    const row={path:file,status:({A:'added',D:'deleted',M:'modified','?':'untracked'})[code]??'unknown',patch:null}
    if (a.include_patch && code!=='?' && budget) {
      const patch=await git(cwd,...opts,w.baseline.head,'--',file)
      if (Buffer.byteLength(patch)<=budget) {
        row.patch=patch
        budget-=Buffer.byteLength(patch)
      }
    }
    entries.push(row)
  }
  return artifacts ? {artifacts:entries} : {files:entries,baseline:w.baseline,truncated:rows.length>entries.length}
}
