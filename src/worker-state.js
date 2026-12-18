import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fail, id } from './worker-native.js'

export function registry(home, workers) {
  if (!home) fail('state_unavailable')
  const dir = join(home, 'swarm-mcp')
  const path = join(dir, 'worker-state.json')
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'))
    if (data.schemaVersion !== 1 || !Array.isArray(data.workers)) fail('invalid_state')
    for (const w of data.workers) {
      const s = w.summary
      if (!/^w_[0-9a-f]{32}$/.test(s.worker_id) || !/^session-[0-9a-f-]{36}$/.test(s.session_id) ||
        !/^[a-f0-9]{8}$/.test(w.owner) || !Array.isArray(w.runs) || !s.policy ||
        !['allow','deny'].includes(s.policy.subagents) || !['allow','deny'].includes(s.policy.team_mode)) fail('invalid_state')
      if (s.status !== 'closed') s.status = 'offline'
      for (const r of w.runs) if (['queued','running'].includes(r.status)) r.status = 'interrupted'
      workers.set(s.worker_id, w)
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return () => {
    const rows = [...workers.values()].filter(w => w.ready).map(({ summary, owner, runs, baseline, worktree }) => ({
      summary, owner, baseline, worktree, ready: true, runs: runs.map(({ final_text, ...metadata }) => metadata),
    }))
    mkdirSync(dir, { recursive: true })
    const tmp = join(dir, id('state-'))
    writeFileSync(tmp, JSON.stringify({ schemaVersion: 1, workers: rows }), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, path)
  }
}
