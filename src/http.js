import http from 'node:http'
import https from 'node:https'
import {readFile} from 'node:fs/promises'
import {isIP} from 'node:net'
import {handler} from './mcp.js'

export async function listen(c,auth,dispatch) {
  const normalized = isIP(c.host)===6 ? new URL('http://['+c.host+']/').hostname : c.host
  if (['[::]','0.0.0.0'].includes(normalized) || normalized.startsWith('[::ffff:')) throw Error('unsafe_binding')
  const local = ['127.0.0.1','::1'].includes(c.host)
  if (!isIP(c.host) || (!local && (!c.allowLan || !c.tls || ['0.0.0.0','::'].includes(c.host))) ||
      !/^\/[A-Za-z0-9_-]+$/.test(c.path)) throw Error('unsafe_binding')
  const active = new Map(), rates = new Map()
  let requests = 0
  function limited(id,limit,burst) {
    const now = Date.now()
    const prev = rates.get(id) ?? {time:now,left:burst}
    const left = Math.min(burst,prev.left + (now-prev.time)*limit/60000)
    if (rates.size >= 4096 && !rates.has(id)) rates.delete(rates.keys().next().value)
    rates.set(id,{time:now,left:Math.max(0,left-1)})
    return left < 1
  }
  async function serve(req,res) {
    const reject = status => { res.writeHead(status,{connection:'close'}); res.end() }
    const host = isIP(c.host) === 6 ? '['+c.host+']' : c.host
    if (req.url !== c.path) return reject(404)
    if (req.method !== 'POST') return reject(405)
    if (![host+':'+server.address().port,...c.allowedHosts].includes(req.headers.host)) return reject(403)
    if (req.headers.origin !== undefined && !c.allowedOrigins.includes(req.headers.origin)) return reject(403)
    if (Number(req.headers['content-length']) > c.maxBodyBytes) return reject(413)
    if (requests >= c.maxConcurrentRequests) return reject(429)
    requests++
    try {
      const grant = await auth.authorize(req.headers.authorization)
      const r = c.rateLimit
      if (!grant) {
        if (limited('ip:'+req.socket.remoteAddress,r.authFailuresPerMinute,r.authFailuresPerMinute)) return reject(429)
        res.setHeader('www-authenticate','Bearer realm="dsh-swarm-mcp"')
        return reject(401)
      }
      const id = grant.id
      if ((active.get(id) ?? 0) >= r.concurrentPerToken || limited(id,r.requestsPerMinute,r.burst)) return reject(429)
      active.set(id,(active.get(id) ?? 0)+1)
      try {
        await handler(c,grant,dispatch)(req,res)
      } finally {
        if (active.get(id) === 1) active.delete(id)
        else active.set(id,active.get(id)-1)
      }
    } finally { requests-- }
  }
  const server = c.tls ? https.createServer({cert:await readFile(c.tls.certFile),key:await readFile(c.tls.keyFile)}) : http.createServer()
  server.requestTimeout = 30000
  server.headersTimeout = 10000
  server.on('request',(req,res) => serve(req,res).catch(error => {
    if (!res.headersSent) res.writeHead(500)
    res.end()
  }))
  await new Promise((resolve,reject) => {
    server.once('error',reject)
    server.listen(c.port,c.host,resolve)
  })
  return {
    port:server.address().port,
    async stop() {
      const timer = setTimeout(()=>server.closeAllConnections(),c.shutdownGraceMs)
      await new Promise(resolve=>server.close(resolve))
      clearTimeout(timer)
    }
  }
}
