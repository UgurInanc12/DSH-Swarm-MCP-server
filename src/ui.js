window.__ModuleLoader__.load({
  id: 'dsh-swarm-mcp-server',
  factory(require) {
    const { createElement: h, useState, useEffect, useRef } = require('react')
    const ns = 'swarmMcp'
    const operator = ['server:read', 'workers:read', 'workers:control', 'filesystem:read', 'providers:read']
    const scopes = [...operator, 'workers:admin', 'providers:manage', 'settings:read',
      'settings:manage', 'conversations:read',
      'conversations:control', 'projects:delete', 'harness:read', 'harness:manage', 'approvals:answer', 'subagents:control']
    const css = `
      .swarm-ui { display:flex; flex-direction:column; gap:16px; color:var(--dsw-alias-label-primary); font-size:13px }
      .swarm-ui section { display:flex; flex-direction:column; gap:10px; padding:16px; background:var(--dsw-alias-settings-card-fill); border:1px solid var(--dsw-alias-settings-card-stroke); border-radius:14px }
      .swarm-ui h2,.swarm-ui h3 { margin:0; font-weight:500; line-height:1.55 }
      .swarm-ui small { color:var(--dsw-alias-label-secondary); font-size:12px }
      .swarm-ui div,.swarm-ui label { display:flex; align-items:center; gap:8px; flex-wrap:wrap }
      .swarm-ui label { justify-content:space-between; min-height:30px }
      .swarm-ui code,.swarm-ui pre { overflow-wrap:anywhere; white-space:pre-wrap; max-height:220px; overflow:auto }
      .swarm-ui button,.swarm-ui select,.swarm-ui input { font:inherit; border:1px solid var(--dsw-alias-border-l2); color:inherit; border-radius:8px; padding:5px 10px; background:var(--dsw-alias-bg-layer-3); max-width:100% }
      .swarm-ui button,.swarm-ui summary,.swarm-ui select { cursor:pointer }
      .swarm-ui .gear { font-size:19px; line-height:19px; padding:5px 8px }
      .swarm-ui .dot { width:8px; height:8px; border-radius:50%; background:var(--dsw-alias-label-secondary) }
      .swarm-ui .dot[data-active=true] { background:var(--dsw-alias-state-success-primary) }
      .swarm-ui details[open] > * + * { margin-top:10px }
      .swarm-ui button:hover { background:var(--dsw-alias-interactive-bg-hover) }
      .swarm-ui button:disabled { opacity:.45; cursor:default }
      .swarm-ui button[role=switch] { display:block; box-sizing:border-box; flex:none; padding:2px; width:36px; height:20px; border:0; border-radius:20px }
      .swarm-ui [role=switch][aria-checked=false] { background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 32%, var(--dsw-alias-label-secondary)) }
      .swarm-ui [role=switch][aria-checked=true] { background:var(--dsw-alias-state-success-primary) }
      .swarm-ui [role=switch]:before { content:""; display:block; width:16px; height:16px; background:var(--dsw-alias-bg-layer-3); border-radius:50% }
      .swarm-ui [role=switch][aria-checked=true]:before { transform:translateX(16px) }
      .swarm-ui button.primary { background:var(--dsw-alias-label-primary); color:var(--dsw-alias-bg-layer-3) }
      .swarm-ui [popover] { margin:auto; color:inherit; background:var(--dsw-alias-bg-layer-3); border:1px solid var(--dsw-alias-border-l2); padding:16px; border-radius:14px; max-width:90vw }
    `
    async function api(route, action, signal) {
      const response = await fetch('api/swarm-mcp-server.' + route, {
        cache: 'no-store', mode: 'same-origin', redirect: 'error', signal,
        ...(action && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(action) })
      })
      const json = await response.json()
      if (!response.ok || !json.ok) throw new Error('request')
      return json.value
    }

    function useStatePoll(interval) {
      const [state, update] = useState({ status: 'loading' })
      const [revision, refresh] = useState(0)
      useEffect(() => {
        const abort = new AbortController()
        let timer
        async function poll() {
          try {
            const next = await api('state', null, abort.signal)
            if (!abort.signal.aborted) update(next)
          } catch (error) {
            if (!abort.signal.aborted) update({ status: 'error' })
          }
          if (!abort.signal.aborted) timer = setTimeout(poll, interval)
        }
        poll()
        return () => { abort.abort(); clearTimeout(timer) }
      }, [revision, interval])
      return [state, () => refresh(v => v + 1)]
    }

    function Icon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 2, 'aria-hidden': true },
      h('path', { d: 'M3 3h18v7H3z M3 14h18v7H3z M6 6.5h3 M6 17.5h3' }))
    }

    function Indicator({ t }) {
      const [state] = useStatePoll(10000)
      const pop = useRef()
      const label = t('nav') + ' · ' + t(state.status)
      return h('div', { className: 'swarm-ui' }, h('style', null, css),
        h('button', { type: 'button', title: label, 'aria-label': label,
          onClick: () => pop.current.togglePopover() }, h(Icon), ' ', t(state.status)),
        h('aside', { ref: pop, popover: 'auto' }, h('strong', null, label), h('p', null, state.endpoint)))
    }

    function Section({ t, useConfig, mutate }) {
      const config = useConfig(s => s.value)
      const [server, refresh] = useStatePoll(3000)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState('')
      const [network, showNetwork] = useState(false)
      const [timed, setTimed] = useState(false)
      const [secret, reveal] = useState('')
      const [logs, setLogs] = useState(null)
      if (!config) return h('p', null, t('loading'))
      async function run(task) {
        if (busy) return
        setBusy(true)
        setNotice('')
        try {
          const result = await task()
          if (result === false) throw new Error('rejected')
          if (result?.token) reveal(result.token)
          setNotice('saved')
          refresh()
        } catch (error) {
          setNotice('failed')
        } finally {
          setBusy(false)
        }
      }
      const change = data => run(() => api('control', data))
      const op = (key, value) => ({ op: 'set', path: key.split('.'), value })
      const button = (key, onClick, primary = false, disabled = false) => h('button',
        { type: 'button', disabled: busy || disabled, onClick, className: primary ? 'primary' : '' }, t(key))
      const toggle = (key, value, prefix = '') => h('label', { key }, t(key), h('button', {
        role: 'switch', type: 'button', 'aria-label': t(key), 'aria-checked': Boolean(value), disabled: busy,
        onClick: () => run(() => mutate([op(prefix + key, !value)]))
      }))
      const field = (name, value, extra) => h('label', null, t(name),
        h('input', { name, defaultValue: value, autoComplete: 'off', ...extra }))
      const submit = key => h('button', { type: 'submit', className: 'primary', disabled: busy }, t(key))
      const form = (action, ...children) => h('form', {
        onSubmit(event) { event.preventDefault(); action(new FormData(event.currentTarget)) }
      }, h('section', null, ...children))
      const scopeFields = selected => scopes.map(s => h('label', { key: s }, s,
        h('input', { type: 'checkbox', name: 'scope', defaultChecked: selected.includes(s), value: s })))
      const clients = (server.tokens || []).filter(row => row.lastUsedAt)
        .sort((a,b) => b.lastUsedAt - a.lastUsedAt)
      const permissions = config.permissions || {}
      return h('main', { className: 'swarm-ui' }, h('style', null, css),
        h('h2', null, t('nav')),
        h('section', null, toggle('enabled', config.enabled), toggle('autoStart', config.autoStart),
          h('div', null, h('i', { className: 'dot', 'data-active': server.status === 'running' }),
            h('strong', null, t(server.status))),
          server.tokens?.length === 0 && h('small', null, t('hint')),
          h('div', null, button('start', () => change({ action: 'start' }), true, !config.enabled || server.status === 'running'),
            button('stop', () => change({ action: 'stop' }), false, server.status !== 'running'),
            button('restart', () => change({ action: 'restart' }), false, !config.enabled),
            h('button', { type: 'button', title: t('connection'), 'aria-label': t('connection'),
              'aria-expanded': network, onClick: () => showNetwork(!network), className: 'gear' }, '⚙︎')),
          network && form(data => run(() => mutate([
            op('host', data.get('host').trim()), op('port', Number(data.get('port')))
          ])), field('host', config.host, { required: true }),
          field('port', config.port, { type: 'number', min: 1024, max: 65535, required: true }),
          server.endpoint && h('code', null, server.endpoint), submit('save'))),
        h('section', null, h('details', null, h('summary', null, t('permissions')),
          toggle('allowLan', config.allowLan),
          ...['projectDeletion', 'harnessSettings', 'existingConversations', 'providerManagement', 'subagents', 'teamMode',
            'questionAnswers', 'approvalResponses', 'settingsWrite'].map(k => toggle(k, permissions[k], 'permissions.')),
          h('label', null, t('filesystemAccess'), h('select', {
            disabled: busy, value: permissions.filesystemAccess,
            onChange: e => run(() => mutate([op('permissions.filesystemAccess', e.target.value)]))
          }, ['none', 'workspace', 'unrestricted'].map(v => h('option', { key: v, value: v }, t(v))))))),
        h('section', null, h('details', null, h('summary', null, t('authentication')),
        secret ? h('section', null, h('strong', { role: 'status' }, t('once')), h('code', null, secret),
          h('div', null, button('copy', () => run(() => navigator.clipboard.writeText(secret))),
            button('dismiss', () => reveal('')))) :
          form(data => change({ action: 'createToken', label: data.get('label'), days: timed ? Number(data.get('days')) : null,
            scopes: data.getAll('scope') }), field('label', 'Codex', { required: true, maxLength: 64 }),
          h('label', null, t('timed'), h('input', {type: 'checkbox', checked: timed,
            onChange: e => setTimed(e.target.checked) })),
          timed ? field('days', 30, { type: 'number', min: 1, max: 365, required: true }) : h('small', null, t('forever')),
          h('small', null, t('scopeWarning')),
          h('details', null, h('summary', null, t('scopes')), ...scopeFields(scopes)),
          submit('createToken')),
        ...(server.tokens || []).map(token => h('section', { key: token.id },
          h('strong', null, token.label, ' · ', token.id),
          h('small', null, token.scopes.join(', '), ' · ', token.expiresAt === null ? t('forever') : new Date(token.expiresAt).toLocaleString()),
          h('details', { key: token.scopes.join(',') }, h('summary', null, t('scopes')),
            form(data => change({ action: 'setScopes', id: token.id, scopes: data.getAll('scope') }),
              ...scopeFields(token.scopes), submit('setScopes'))),
          token.expiresAt !== null && button('removeExpiry', () => change({ action: 'removeExpiry', id: token.id })),
          h('div', null, ...['regenerateToken', 'revokeToken'].map(action => button(action, () => {
            if (window.confirm(t('confirm'))) change({ action, id: token.id })
          }, false, Boolean(secret)))))))),
        form(data => {
          const raw = data.get('questionGraceMs')
          const value = Number(raw)
          if (raw === null || String(raw).trim() === '' || !Number.isInteger(value) || value < 0 || value > 60000) {
            setNotice('failed')
            return
          }
          return run(() => mutate([op('interaction.questionGraceMs', value)]))
        }, h('h3', null, t('interaction')),
        field('questionGraceMs', config.interaction?.questionGraceMs ?? 0,
          { type: 'number', min: 0, max: 60000, step: 1, required: true }),
        h('small', null, t('questionGraceHelp')), submit('save')),
        h('section', null, h('h3', null, t('clients')),
          clients.length === 0 && h('small', null, t('empty')),
          ...clients.map(client => {
            const active = server.status === 'running' && Date.now() - client.lastUsedAt < 300000
            return h('div', {key: client.id}, h('i', {className: 'dot', 'data-active': active}),
              h('strong', null, client.label),
              h('small', null, t(active ? 'recent' : 'inactive'), ' · ', t('last'), ' ',
                new Date(client.lastUsedAt).toLocaleString()))
          })),
        h('div', null, button('logs', () => run(async () => setLogs(await api('logs'))))),
        logs && h('pre', null, JSON.stringify(logs, null, 2)),
        notice && h('strong', { role: 'status', style: { position: 'sticky', bottom: 0,
          padding: 8, background: 'var(--dsw-alias-bg-layer-3)' } }, t(notice)))
    }

    return {
      inject: ['slots', 'locale', 'configForms', 'connection'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(ns, /* dictionaries */ {}), 'MCP Server locales')
        const t = ctx.locale.bind(ns)
        const form = ctx.configForms.get('swarm-mcp-server')
        const slot = (name, component, options) => ctx.slots.inject(name, () => ctx.slots.register({
          name, locale: ns, id: 'mcp-server', ...options
        }, component))
        slot('settings.section', Section, { order: 22, label: () => t('nav'),
          inject: () => ({ hooks: { config: form }, mutate: ops => form.mutate(ops) }) })
        slot('settings.section.icon', Icon)
        slot('sidebar.footer.action', Indicator, { id: 'mcp-server-status', order: 10 })
      }
    }
  }
})
