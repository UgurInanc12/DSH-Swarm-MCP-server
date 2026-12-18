import {execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'

const endpoint='http://127.0.0.1:8765/mcp'
function secret() {
  const script = "$ErrorActionPreference='Stop'; $s=Get-Content -LiteralPath (Join-Path $env:LOCALAPPDATA 'DshSwarm/codex.dpapi') | ConvertTo-SecureString; [Net.NetworkCredential]::new('local', $s).Password"
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>k.toLowerCase()!=="psmodulepath"))
  const value=execFileSync(process.env.SystemRoot+"/System32/WindowsPowerShell/v1.0/powershell.exe",['-NoProfile','-NonInteractive','-Command',script],
    {env,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()
  if (!/^dshmcp_[a-f0-9]{8}_[A-Za-z0-9_-]{43}$/.test(value)) throw Error('Invalid local credential')
  return value
}
export function client() {
  const authorization='Bearer '+secret()
  return async message=>{
    const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(65000),
      headers:{authorization,'content-type':'application/json',accept:'application/json, text/event-stream'},
      body:JSON.stringify(message)})
    if (!response.ok) throw Error('HTTP '+response.status)
    const text=await response.text()
    if (!text) return []
    if (response.headers.get('content-type')?.includes('text/event-stream'))
      return text.split(/\r?\n/).filter(line=>line.startsWith('data:') && line.slice(5).trim()).map(line=>JSON.parse(line.slice(5)))
    return [JSON.parse(text)]
  }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const send=client()
  const write=v=>process.stdout.write(JSON.stringify(v)+'\n')
  createInterface({input:process.stdin}).on('line',async line=>{
    let message
    try {
      message=JSON.parse(line)
      for(const row of await send(message)) write(row)
    } catch (error) {
      if (message?.id!==undefined) write({jsonrpc:'2.0',id:message.id,error:{code:-32603,message:'Local DSH request failed'}})
    }
  })
}
