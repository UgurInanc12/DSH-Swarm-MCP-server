import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, link, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { admitImages, encodedImages } from '../../src/images.js'

const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const url = 'data:image/png;base64,' + data

test('image admission checks capability, file gate and containment before sending', async t => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'swarm-images-')))
  t.after(() => rm(cwd, {recursive:true,force:true}))
  const summary = {cwd,model:{provider:'test',model:'test'}}
  const grant = {scopes:['filesystem:read']}
  const config = {permissions:{filesystemAccess:'workspace'}}
  let calls = 0
  const ctx = {get:()=>({admitPromptContent:parts=>{ calls++; return parts }}),
    llm:{resolveModelInfo:()=>({inputModalities:['image']})}}
  const file = join(cwd,'view.png')
  await writeFile(file, Buffer.from(data, 'base64'))
  const send = images => admitImages(ctx,config,grant,summary,images)
  assert.deepEqual(await send(['view.png',url]), Array(2).fill({type:'image',mediaType:'image/png',data}))
  for (const bad of [file,'../view.png','.git/view.png','a.png:bad','view.png/../x.png','missing.png',
    'https://example.com/a.png','data:image/png;base64,xxx',url+'!',url.replace('png','jpeg')]) {
    await assert.rejects(send([url,bad]))
  }
  await assert.rejects(encodedImages(Array(5).fill(url)))
  await assert.rejects(encodedImages(['data:image/png;base64,'+Buffer.alloc(8388609).toString('base64')]),{code:'image_too_large'})
  await link(file,join(cwd,'copy.png'))
  await assert.rejects(send(['view.png']),{code:'image_path_invalid'})
  config.permissions.filesystemAccess = 'none'
  await assert.rejects(send(['view.png']),{code:'image_path_invalid'})
  config.permissions.filesystemAccess = 'workspace'
  grant.scopes = []
  await assert.rejects(send(['view.png']),{code:'image_path_invalid'})
  ctx.llm.resolveModelInfo = () => ({inputModalities:['text']})
  await assert.rejects(send([url]),{code:'image_model_unsupported'})
  assert.equal(calls,1)
})
