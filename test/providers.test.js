import { test } from 'node:test'
import assert from 'node:assert/strict'
import { provider } from '../src/providers.js'

const route_id = 'scratch'
const profile = {api:'openai-completions', models:[{id:'foo'}], baseURL:'https://example.invalid',
  apiKeyEnv:'DSH_SWARM_SCRATCH_API_KEY'}
const llm = {listProviders:()=>[], listConfigurableProviders:()=>[]}
test('Provider management refuses secrets in profiles and built-in changes', async () => {
  const ctx = {llm,settings:{describe:()=>[{ns:'llm-pi-ai',revision:2}]}}
  for (const patch of [{headers:{Authorization:'secret'}},{baseURL:'https://example.invalid?key=x'}]) {
    await assert.rejects(provider(ctx,'dsh_add_provider',{route_id,profile:{...profile,...patch}}),
      {code:'invalid_provider_profile'})
  }
  await assert.rejects(provider(ctx,'dsh_remove_provider',{route_id:'deepseek-account'}),
    {code:'unsupported_provider_kind'})
  await assert.rejects(provider(ctx,'dsh_update_provider',{route_id,profile,expected_revision:'1'}),
    {code:'settings_conflict'})
})
test('Credential write failure reverts the route at the next revision', async () => {
  const writes = []
  const ctx = {llm,settings:{
    describe:()=>[{ns:'llm-pi-ai',revision:writes.length}],
    mutate:async (ns,[op],rev)=>writes.push([ns,op.op,rev])
  },credentials:{describe:async()=>({configured:false}),set:async()=>{throw Error('offline')}}}
  await assert.rejects(provider(ctx,'dsh_add_provider',{route_id,profile,api_key:'dummy'}),
    {code:'credential_write_failed'})
  assert.deepEqual(writes,[['llm-pi-ai','set',0],['llm-pi-ai','unset',1]])
})
test('Provider references cannot be reused or redirected', async () => {
  const descriptor = {ns:'llm-pi-ai',revision:1}
  const ctx = {llm,settings:{describe:()=>[descriptor]},credentials:{describe:async()=>({configured:true})}}
  for (const patch of [{apiKeyEnv:'OTHER_KEY'},{}]) {
    await assert.rejects(provider(ctx,'dsh_add_provider',{route_id,profile:{...profile,...patch}}),{code:'forbidden'})
  }
  await assert.rejects(provider(ctx,'dsh_add_provider',{route_id,profile:{...profile,baseURL:'http://example.invalid'}}),
    {code:'invalid_provider_profile'})
  descriptor.user = {providers:{scratch:profile}}
  await assert.rejects(provider(ctx,'dsh_update_provider',{route_id,profile:{...profile,baseURL:'https://other.invalid'}}),
    {code:'forbidden'})
  descriptor.value = {providers:{other:{apiKeyEnv:profile.apiKeyEnv}}}
  await assert.rejects(provider(ctx,'dsh_remove_provider',{route_id,delete_credential:true}),{code:'forbidden'})
})
