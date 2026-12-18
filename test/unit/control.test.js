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
