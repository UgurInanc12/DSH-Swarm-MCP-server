import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'

const prefix = 'dsh-swarm-mcp-server/token-'
const digest = secret => createHash('sha256').update(secret).digest()
const known = new Set('server:read workers:read workers:control filesystem:read providers:read conversations:read conversations:control projects:delete harness:read harness:manage providers:manage approvals:answer subagents:control settings:read settings:manage workers:admin'.split(' '))
const validScopes = s => Array.isArray(s) && s.length && s.every(x => known.has(x))

export function tokens(store) {
  const recent = new Map()
  async function get(id) {
    if (!/^[a-f0-9]{8}$/.test(id)) return
    const record = await store.readRecord(prefix + id)
    const p = record?.payload
    if (record?.kind === 'grant' && p?.v === 1 && p.tokenId === id && p.revokedAt === null &&
        (p.expiresAt === null || Number.isFinite(p.expiresAt) && p.expiresAt > Date.now()) &&
        validScopes(p.scopes) && /^[A-Za-z0-9_-]{43}$/.test(p.tokenHash)) return p
  }
  async function create({label, scopes, days},expiry) {
    if (!validScopes(scopes) || typeof label !== 'string' || !label.trim() || label.length > 80 ||
        days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) throw Error('invalid_token_options')
    const tokenId = randomBytes(4).toString('hex')
    const secret = randomBytes(32).toString('base64url')
    const createdAt = Date.now()
    const payload = {v:1, tokenId, label, scopes, createdAt, expiresAt:expiry === undefined ? (days === null ? null : createdAt + days*86400000) : expiry,
      tokenHash:digest(secret).toString('base64url'), lastUsedAt:null, revokedAt:null}
    await store.modifyRecord(prefix + tokenId, async current => {
      if (current) throw Error('token_collision')
      return {kind:'grant',payload}
    })
    return {token:'dshmcp_' + tokenId + '_' + secret}
  }
  async function revoke(id) {
    if (!await get(id)) throw Error('unknown_token')
    await store.modifyRecord(prefix + id, async current => {
      if (!current || current.payload.revokedAt !== null) throw Error('unknown_token')
      return {...current,payload:{...current.payload,revokedAt:Date.now()}}
    })
    return {ok:true}
  }
  async function changeGrant(id, scopes) {
    if (scopes !== undefined && !validScopes(scopes)) throw Error('invalid_scopes')
    const previous = await get(id)
    if (!previous) throw Error('unknown_token')
    await store.modifyRecord(prefix + id, async current => {
      const p = current?.payload
      if (!p || p.tokenHash !== previous.tokenHash || p.revokedAt !== null ||
          (p.expiresAt !== null && !(p.expiresAt > Date.now()))) throw Error('unknown_token')
      return {...current, payload:{...p, ...(scopes ? {scopes:[...scopes]} : {expiresAt:null})}}
    })
    return {ok:true}
  }
  return {
    create, revoke, changeGrant,
    async canAnswerQuestions(id) {
      const grant = await get(id)
      return !!grant && grant.scopes.includes('workers:read') && grant.scopes.includes('workers:control')
    },
    removeExpiry: id => changeGrant(id),
    async rotate(id) {
      const p = await get(id)
      if (!p) throw Error("unknown_token")
      const fresh = await create({...p,days:30},p.expiresAt)
      try { await revoke(id) } catch (error) {
        await revoke(fresh.token.split("_")[1])
        throw error
      }
      return fresh
    },
    async list() {
      const rows = []
      for (const {key} of await store.listRecords()) {
        if (!key.startsWith(prefix)) continue
        const id = key.slice(prefix.length)
        const p = await get(id)
        if (p) rows.push({id,label:p.label,scopes:p.scopes,expiresAt:p.expiresAt,
          lastUsedAt:recent.get(id) ?? p.lastUsedAt ?? null})
      }
      return rows
    },
    async authorize(header) {
      const match = /^Bearer dshmcp_([a-f0-9]{8})_([A-Za-z0-9_-]{43})$/.exec(header)
      if (!match) return
      const p = await get(match[1])
      if (timingSafeEqual(digest(match[2]),p ? Buffer.from(p.tokenHash,'base64url') : Buffer.alloc(32)) && p) {
        const now = Date.now()
        recent.set(p.tokenId,now)
        // Keep polling accurate without rewriting the credential store on every request.
        if (now - (p.lastUsedAt ?? 0) >= 60000) {
          await store.modifyRecord(prefix + p.tokenId, async current => {
            const active = current?.payload
            if (active?.tokenHash !== p.tokenHash || active.revokedAt !== null) throw Error('unknown_token')
            if (now - (active.lastUsedAt ?? 0) < 60000) return undefined
            return {...current,payload:{...active,lastUsedAt:now}}
          })
        }
        return {id:p.tokenId,scopes:p.scopes}
      }
    }
  }
}
