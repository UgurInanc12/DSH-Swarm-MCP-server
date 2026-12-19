import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { Config } from '../../src/config.js'
import { registerControl } from '../../src/control.js'

test('local feature switches default on while the listener and LAN stay off', () => {
  const c = Config({})
  assert.equal(c.enabled.get(), false)
  assert.equal(c.autoStart.get(), false)
  assert.equal(c.allowLan.get(), false)
  for (const [key,value] of Object.entries(c.permissions.get())) {
    assert.equal(value,key === 'filesystemAccess' ? 'workspace' : true,key)
  }
  assert.equal(Config({permissions:{settingsWrite:false}}).permissions.get().settingsWrite,false)
  assert.equal(c.permissions.get().questionAnswers, true)
  assert.equal(c.maxConcurrentWorkers.get(), 5)
  assert.equal(Config({ maxConcurrentWorkers: 30 }).maxConcurrentWorkers.get(), 30)
  assert.throws(() => Config({ maxConcurrentWorkers: 33 }))
})

test('bundle registers localized settings, icon and sidebar status', () => {
  let bundle
  runInNewContext(readFileSync('client.js', 'utf8'), {
    window: { __ModuleLoader__: { load(module) { bundle = module } } }
  })
  const slots = []
  bundle.factory(name => { assert.equal(name, 'react'); return {} }).apply({
    effect: fn => fn(),
    locale: {
      register(ns, dictionaries) {
        assert.equal(dictionaries.en.nav, 'MCP Server')
        assert.ok(dictionaries.zh.nav)
      },
      bind: () => key => key
    },
    configForms: { get: key => assert.equal(key, 'swarm-mcp-server') },
    slots: { inject: (name, fn) => fn(), register: options => slots.push(options) }
  })
  assert.equal(slots[0].name, 'settings.section')
  assert.equal(slots[0].order, 22)
  assert.equal(slots[0].id, slots[1].id)
  assert.equal(slots[2].name, 'sidebar.footer.action')
})

test('control route rejects invalid payloads and masks controller errors', async () => {
  const routes = {}
  registerControl({
    inject: (deps, fn) => fn({ connection: { fetch: { register: route => { routes[route.path] = route.fetch } } } })
  }, {
    control(action) {
      if (action.action === 'stop') throw Error('private')
      return action
    }
  })
  const url = '/api/swarm-mcp-server.control'
  function post(input, site = 'same-origin') {
    return routes[url](new Request('http://localhost' + url, {
      method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': site },
      body: JSON.stringify(input)
    }))
  }
  assert.equal((await post({ action: 'start' }, 'cross-site')).status, 403)
  assert.equal((await post({ action: 'start', extra: true })).status, 400)
  assert.equal((await post({ action: 'createToken', label: 'a', scopes: ['*'] })).status, 400)
  assert.equal((await post({ action: 'createToken', label: 'a'.repeat(5000) })).status, 413)
  const response = await post({ action: 'createToken', label: 'client' })
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const scopes = (await response.json()).value.scopes
  assert.equal(scopes.length,16)
  assert(scopes.includes('workers:admin') && scopes.includes('projects:delete'))
  const limited = await post({action:'createToken',label:'limited',scopes:['server:read']})
  assert.deepEqual((await limited.json()).value.scopes,['server:read'])
  assert.doesNotMatch(await (await post({ action: 'stop' })).text(), /private/)
})

test('question grace defaults to zero and accepts only integer milliseconds up to 60000', () => {
  assert.equal(Config({}).interaction.get().questionGraceMs, 0)
  for (const value of [0, 15000, 60000]) {
    assert.equal(Config({ interaction: { questionGraceMs: value } }).interaction.get().questionGraceMs, value)
  }
  const kept = Config({ interaction: { answerTimeoutMs: 1234, questionGraceMs: 500 } }).interaction.get()
  assert.equal(kept.answerTimeoutMs, 1234)
  assert.equal(kept.questionGraceMs, 500)
  for (const value of [-1, 60001, 1.5]) {
    assert.throws(() => Config({ interaction: { questionGraceMs: value } }), String(value))
  }
})

test('question grace UI edits only interaction.questionGraceMs with a localized description', async () => {
  const en = JSON.parse(readFileSync('locale/en.json', 'utf8'))
  const zh = JSON.parse(readFileSync('locale/zh.json', 'utf8'))
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
  for (const key of ['interaction', 'questionGraceMs', 'questionGraceHelp']) {
    assert.ok(en[key]?.trim(), 'en.' + key)
    assert.ok(zh[key]?.trim(), 'zh.' + key)
  }
  const fields = { questionGraceMs: '15000' }
  let bundle
  const source = readFileSync('src/ui.js', 'utf8')
    .replace('/* dictionaries */ {}', () => JSON.stringify({ en, zh }))
  runInNewContext(source, {
    window: { __ModuleLoader__: { load(module) { bundle = module } } },
    FormData: class { get(name) { return fields[name] ?? null } },
  })
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: initial => [initial, () => {}],
    useEffect() {},
    useRef: () => ({ current: null }),
  }
  const registry = bundle.factory(name => { assert.equal(name, 'react'); return react })
  let section
  registry.apply({
    effect: fn => fn(),
    locale: { register() {}, bind: () => key => key },
    configForms: { get: key => assert.equal(key, 'swarm-mcp-server') },
    slots: { inject: (name, fn) => fn(), register(options, component) {
      if (options.name === 'settings.section') section = { ...options, component }
    } }
  })
  const calls = []
  const tree = section.component({
    t: key => key,
    useConfig: select => select({ value: { enabled: false, interaction: { questionGraceMs: 15000, answerTimeoutMs: 600000 } } }),
    mutate: ops => calls.push(ops),
  })
  const walk = node => node && typeof node === 'object'
    ? [node, ...(node.children || []).flat(Infinity).flatMap(walk)] : []
  const all = walk(tree)
  const input = all.find(node => node.type === 'input' && node.props.name === 'questionGraceMs')
  assert.ok(input)
  assert.equal(input.props.defaultValue, 15000)
  assert.deepEqual({ type: input.props.type, min: input.props.min, max: input.props.max,
    step: input.props.step, required: input.props.required },
  { type: 'number', min: 0, max: 60000, step: 1, required: true })
  assert.ok(all.some(node => node.type === 'small' && node.children[0] === 'questionGraceHelp'))
  const form = all.find(node => node.type === 'form' && walk(node).includes(input))
  assert.ok(form)
  async function submit(value) {
    fields.questionGraceMs = value
    form.props.onSubmit({ preventDefault() {}, currentTarget: {} })
    await new Promise(resolve => setImmediate(resolve))
  }
  await submit('15000')
  await submit('60000')
  await submit('0')
  assert.deepEqual(JSON.parse(JSON.stringify(calls.flat())), [15000, 60000, 0].map(value => ({
    op: 'set', path: ['interaction', 'questionGraceMs'], value
  })))
  for (const value of ['', '60001', '-1', '1.5']) await submit(value)
  assert.equal(calls.length, 3, 'invalid values must not mutate config')
})
