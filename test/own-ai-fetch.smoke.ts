import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { fetchChat, ownInputFromChatBody } from '../src/main/modules/clone/ownChatFetch'
import { OwnAiError, setOwnAiRoute, type OwnChatInput } from '../src/main/modules/clone/ownAiRoute'
import { extractModelMessageContent } from '../src/main/modules/clone/aiResponse'
import { callVision } from '../src/main/modules/mix-pool/tagger'
import { eraseRegionProduct, generateWithGrs } from '../src/main/modules/live-photo/pasteReplace'

const IMG = { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }
const body = (content: unknown) => JSON.stringify({ model: 'm', messages: [{ role: 'system', content: 'sys' }, { role: 'user', content }] })

async function main() {
  assert.deepEqual(ownInputFromChatBody(body([{ type: 'text', text: 'ask' }, IMG, { type: 'text', text: 'shot 2' }, IMG, { type: 'text', text: 'end' }])), {
    system: 'sys', prompt: 'ask\n\nend', images: [{ mimeType: 'image/png', base64: 'AAAA' }, { label: 'shot 2', mimeType: 'image/png', base64: 'AAAA' }],
  })
  assert.equal(ownInputFromChatBody(body([{ type: 'text', text: 'a' }, { type: 'image_url', image_url: { url: 'https://x/y.png' } }])), null, '网址图片走平台')
  assert.equal(ownInputFromChatBody(body([{ type: 'text', text: 'a' }, { type: 'video_url', video_url: {} }])), null)

  const realFetch = globalThis.fetch
  const dir = await mkdtemp(join(tmpdir(), 'own-fetch-'))
  let platform = 0
  let image: Buffer = Buffer.alloc(0)
  let ownImages = 0
  const seen: OwnChatInput[] = []
  const png = (w: number, h: number, color: string) => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer()
  try {
    globalThis.fetch = (async (url: string) => {
      platform += 1
      if (String(url).endsWith('/v1/api/generate')) return new Response(JSON.stringify({ id: '1', results: [{ url: 'https://img/1.png' }] }))
      if (String(url) === 'https://img/1.png') return new Response(new Uint8Array(await png(300, 300, '#808080')))
      return new Response(JSON.stringify({ choices: [{ message: { content: 'platform' } }] }))
    }) as typeof fetch
    const ask = async () => extractModelMessageContent(await (await fetchChat('https://p/v1/chat/completions', { headers: {}, body: body('hi'), timeoutMs: 5000 })).text())
    assert.equal(await ask(), 'platform', '没打开就走平台')
    setOwnAiRoute({
      chat: async (input) => (seen.push(input), { source: 'chatgpt', model: 'ChatGPT', content: '{"a":"b"}' }),
      image: async () => ((ownImages += 1), image.length ? { source: 'chatgpt', model: 'ChatGPT', data: image } : null),
    })
    platform = 0
    assert.equal(await ask(), '{"a":"b"}')
    assert.equal(platform, 0)
    assert.equal(seen.at(-1)!.timeoutMs, 5000)
    const target = { kind: 'hub', style: 'openai_chat', baseUrl: 'https://p', apiKey: 'k', model: 'm' } as const
    const file = join(dir, 'scene.png')
    await sharp(await png(300, 300, '#808080')).toFile(file)
    assert.equal(await callVision(target, 'sys', [{ text: 'q' }, { text: 'frame 1' }, { imagePath: file }]), '{"a":"b"}')
    assert.equal(seen.at(-1)!.images[0].label, 'frame 1')
    assert.equal(seen.at(-1)!.prompt, 'q')

    const credentials = { grsaiApiKey: 'k' } as never
    const draw = (outputPath: string) => generateWithGrs({ credentials, prompt: 'p', imagePaths: [], aspectRatio: '1:1', outputPath, uploadKeyPrefix: 'x' })
    image = await png(300, 300, '#112233')
    assert.deepEqual(await draw(join(dir, 'a.png')), { model: 'ChatGPT', own: true })
    assert.equal(platform, 0, '自己的账号出图不碰平台')
    image = await png(300, 500, '#112233')
    assert.equal((await draw(join(dir, 'b.png'))).own, undefined, '比例不对走平台')
    assert.ok(platform > 0)
    // 没额度
    image = Buffer.alloc(0)
    assert.equal((await draw(join(dir, 'c.png'))).own, undefined)
    setOwnAiRoute({ chat: async () => { throw new Error('boom') }, image: async () => { throw new OwnAiError('refused', '不合规') } })
    assert.equal(await ask(), 'platform', '意外出错走平台')
    await assert.rejects(draw(join(dir, 'd.png')), /不合规/)

    // 擦除：画面没动就用；把整张图改了就不用（改走平台；这里没有图床配置，所以会报错，说明确实去了平台）
    const erase = (outputPath: string) => eraseRegionProduct({ credentials, scenePath: file, region: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 } as never, outputPath })
    setOwnAiRoute({ chat: async () => null, image: async () => ((ownImages += 1), { source: 'chatgpt', model: 'ChatGPT', data: image }) })
    image = await png(300, 300, '#828282')
    assert.equal((await erase(join(dir, 'e.png'))).model, 'ChatGPT')
    assert.ok((await readFile(join(dir, 'e.png'))).length)
    image = await png(300, 300, '#ff0000')
    await assert.rejects(erase(join(dir, 'f.png')))
    console.log('own-ai-fetch ok')
  } finally {
    globalThis.fetch = realFetch
    setOwnAiRoute(null)
    await rm(dir, { recursive: true, force: true })
  }
}
void main().catch((error) => { console.error(error); process.exitCode = 1 })
