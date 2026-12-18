const operator = ['server:read', 'workers:read', 'workers:control', 'filesystem:read', 'providers:read']
const supported = new Set([...operator, 'workers:admin', 'providers:manage', 'settings:read',
  'settings:manage', 'conversations:read',
  'conversations:control', 'projects:delete', 'harness:read', 'harness:manage', 'approvals:answer', 'subagents:control'])

function parseAction(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return
  const { action, label, days = 30, scopes = [...supported], id } = body
  const only = (...keys) => Object.keys(body).every(k => k === 'action' || keys.includes(k))
  if (['start', 'stop', 'restart'].includes(action) && only()) return { action }
  if (['regenerateToken', 'revokeToken', 'removeExpiry'].includes(action) && only('id') &&
      typeof id === 'string' && /^[a-f0-9]{8}$/.test(id)) return { action, id }
  const validScopes = Array.isArray(scopes) && scopes.length && scopes.length === new Set(scopes).size &&
    scopes.every(s => supported.has(s))
  if (action === 'setScopes' && only('id','scopes') && typeof id === 'string' &&
      /^[a-f0-9]{8}$/.test(id) && Object.hasOwn(body,'scopes') && validScopes) return { action, id, scopes }
  if (action === 'createToken' && only('label', 'days', 'scopes') &&
      typeof label === 'string' && label.trim() && label.length <= 64 && !/[\p{Cc}]|dshmcp_/iu.test(label) &&
      (days === null || Number.isInteger(days) && days > 0 && days <= 365) && validScopes) {
    return { action, label: label.trim(), days, scopes: [...scopes] }
  }
}

function reply(status, value) {
  return Response.json(status === 200 ? { ok: true, value } : { ok: false, error: { code: value } },
    { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}

async function change(request, controller) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return reply(415, 'content_type')
  }
  if (Number(request.headers.get('content-length')) > 4096) return reply(413, 'body_limit')
  const bytes = await request.arrayBuffer()
  if (bytes.byteLength > 4096) return reply(413, 'body_limit')
  let action
  try {
    action = parseAction(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  } catch (error) {
    return reply(400, 'bad_json')
  }
  if (!action) return reply(400, 'invalid_action')
  return reply(200, await controller.control(action))
}

export function registerControl(ctx, controller) {
  // DSH Connection exact routes check the owner Peer before invoking these handlers.
  ctx.inject(['connection'], scope => {
    for (const name of ['state', 'logs', 'control']) {
      const method = name === 'control' ? 'POST' : 'GET'
      scope.connection.fetch.register({
        path: '/api/swarm-mcp-server.' + name,
        methods: [method],
        requestBody: 'buffered',
        async fetch(request) {
          if (request.method !== method) return reply(405, 'method')
          const site = request.headers.get('sec-fetch-site')
          if (site && site !== 'same-origin') return reply(403, 'origin')
          try {
            if (name === 'control') return await change(request, controller)
            return reply(200, await controller[name]())
          } catch (error) {
            // Never relay host exception text, which may contain a bearer value.
            return reply(500, 'control_failed')
          }
        }
      })
    }
  })
}
