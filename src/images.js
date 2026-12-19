import { open, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { fail } from './worker-native.js'

async function localImage(cwd, file, remaining) {
  if (!cwd || path.isAbsolute(file) || file.includes(':') || !/\.(png|jpe?g)$/i.test(file) ||
      file.split(/[\\/]/).some(part => !part || part.startsWith('.') || /[ .]$/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) fail('image_path_invalid')
  try {
    const target = path.resolve(cwd, file)
    if (await realpath(target) !== target || await realpath(cwd) !== cwd) fail('image_path_invalid')
    const expected = await stat(target, {bigint:true})
    if (!expected.isFile() || expected.nlink !== 1n) fail('image_path_invalid')
    const fd = await open(target, 'r')
    try {
      const identity = await fd.stat({bigint:true})
      if (identity.dev !== expected.dev || identity.ino !== expected.ino) fail('image_path_invalid')
      const info = await fd.stat()
      if (!info.isFile() || info.nlink !== 1 || await realpath(target) !== target) fail('image_path_invalid')
      if (info.size > remaining) fail('image_too_large')
      const data = Buffer.alloc(info.size)
      const { bytesRead } = await fd.read(data, 0, info.size, 0)
      if (bytesRead !== info.size) fail('image_unreadable')
      return data
    } finally { await fd.close() }
  } catch (error) {
    if (error.code?.startsWith('image_')) throw error
    fail('image_unreadable')
  }
}

export async function encodedImages(images, cwd) {
  if (!Array.isArray(images) || !images.length || images.length > 4) fail('invalid_images')
  let remaining = 8 * 1024 * 1024
  const parts = []
  for (const value of images) {
    if (typeof value !== 'string') fail('invalid_image')
    const inline = /^data:(image\/(?:png|jpeg));base64,/.exec(value)
    const raw = inline && value.slice(inline[0].length)
    if (inline && Buffer.byteLength(raw,'base64') > remaining) fail('image_too_large')
    const bytes = inline ? Buffer.from(raw, 'base64') : await localImage(cwd, value, remaining)
    remaining -= bytes.length
    if (remaining < 0) fail('image_too_large')
    const mediaType = bytes.subarray(0,8).toString('hex') === '89504e470d0a1a0a' ? 'image/png'
      : bytes.subarray(0,3).toString('hex') === 'ffd8ff' ? 'image/jpeg' : null
    const data = bytes.toString('base64')
    if (!mediaType || (inline && (mediaType !== inline[1] || data !== raw))) fail('invalid_image')
    parts.push({type:'image',mediaType,data})
  }
  return parts
}

export async function admitImages(ctx, config, grant, summary, images) {
  if (!images) return []
  const attachments = ctx.get('attachments')
  if (!attachments?.admitPromptContent) fail('attachments_unavailable')
  const {provider,model} = summary.model
  const info = await ctx.llm.resolveModelInfo(provider,model)
  if (!info.inputModalities?.includes('image')) fail('image_model_unsupported')
  const allowPaths = grant.scopes.includes('filesystem:read') &&
    ['workspace','unrestricted'].includes(config.permissions.filesystemAccess)
  const parts = await encodedImages(images, allowPaths ? summary.cwd : undefined)
  try {
    return await attachments.admitPromptContent(parts)
  } catch (error) {
    fail(attachments.isAttachmentError?.(error) ? 'invalid_image' : 'attachment_failed')
  }
}
