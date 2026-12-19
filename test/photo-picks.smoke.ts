import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { autoPickPhotos } from '../src/shared/photoPicks'

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vg-photo-picks-'))
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  const { photoPicksService, setPhotoPickDepsForTest } = await import('../src/main/modules/tiktok-publisher/photoPicks')
  const draw = async (seed: number, size = [900, 1200]) => {
    let s = seed * 7919 + 13
    const rand = () => (s = (s * 48271) % 2147483647) / 2147483647
    const dots = Array.from({ length: 24 }, () => `<circle cx="${rand() * 900}" cy="${rand() * 1200}" r="${30 + rand() * 150}" fill="hsl(${rand() * 360} 45% ${25 + rand() * 60}%)"/>`).join('')
    return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 1200" width="${size[0]}" height="${size[1]}"><rect width="900" height="1200" fill="#ddd"/>${dots}</svg>`)).png().toBuffer()
  }
  const save = async (name: string, data: sharp.Sharp) => { const file = path.join(root, name); await data.jpeg({ quality: 85 }).toFile(file); return file }
  try {
    const a = await save('a.jpg', sharp(await draw(1)))
    const b = await save('b.jpg', sharp(await draw(2)))
    const c = await save('c.jpg', sharp(await draw(3)))
    const d = await save('d.jpg', sharp(await draw(4)))
    const small = await save('small.jpg', sharp(await draw(5, [300, 400])))
    const edited = {
      cropped: await save('a-crop.jpg', sharp(await draw(1)).extract({ left: 40, top: 50, width: 820, height: 1100 })),
      flipped: await save('a-flip.jpg', sharp(await draw(1)).flop()),
      brighter: await save('a-bright.jpg', sharp(await draw(1)).modulate({ brightness: 1.08, saturation: 1.2 }).resize(720)),
    }
    let tasks: any[] = []
    const marked: string[] = []
    setPhotoPickDepsForTest({
      products: async () => [
        { id: 'p1', name: 'Pearl', code: 'A-1', assets: {}, images: [{ filePath: a }, { filePath: b }, { filePath: path.join(root, 'gone.jpg') }], tiktokProductIds: ['99'] },
        { id: 'p2', name: 'Nothing', assets: {} },
      ] as any,
      made: async () => [
        { path: c, source: 'scene', ai: true, createdAt: 5, productId: 'p1' },
        { path: d, source: 'frame', ai: false, createdAt: 9, productId: 'p1' },
        { path: b, source: 'template', ai: true, createdAt: 1 },
      ],
      tasks: async () => tasks,
      markUsed: async (paths) => { marked.push(...paths) },
    })

    const rows = await photoPicksService.products()
    assert.deepEqual(rows.map((row) => row.id), ['p1'], 'styles without photos are hidden')
    const photos = await photoPicksService.photos('p1')
    assert.deepEqual(photos.map((item) => [path.basename(item.path), item.source, item.ai]), [['a.jpg', 'product', false], ['b.jpg', 'product', true], ['d.jpg', 'frame', false], ['c.jpg', 'scene', true]], 'missing files dropped; AI flag follows the file')

    const post = { id: 't1', kind: 'photo', photoPaths: [a], connectionUid: 'acc', connectionName: '主号', state: 'draft', createdAt: 0, updatedAt: 0 } as any
    tasks = [post]
    assert.equal((await photoPicksService.check({ paths: [a] }))[0]!.inDraft, true)
    assert.equal((await photoPicksService.check({ paths: [a], taskId: 't1' }))[0]!.inDraft, undefined, 'not compared with itself')

    post.state = 'scheduled'
    await photoPicksService.sync([post])
    await photoPicksService.sync([post])
    assert.deepEqual(marked, [a], 'recorded once')
    const all = [b, ...Object.values(edited), c, d, small]
    const checks = await photoPicksService.check({ paths: all })
    assert.deepEqual(checks.map((item) => Boolean(item.used)), [false, true, true, true, false, false, false], 'edited copies count as posted, other photos do not')
    assert.equal(checks[1]!.used!.account, '主号')
    assert.equal((await photoPicksService.check({ paths: [c, a, edited.flipped], taskId: 't1' }))[2]!.sameAs, 1)
    assert.equal(checks[6]!.small, true)
    assert.equal(checks[4]!.ai, true)

    const picked = autoPickPhotos(photos, new Map((await photoPicksService.check({ paths: photos.map((item) => item.path) })).map((item) => [item.path, item])))
    assert.deepEqual(picked, [b, c], 'posted photos and video frames are never auto-picked')

    post.state = 'failed'
    await photoPicksService.sync([post])
    assert.equal((await photoPicksService.check({ paths: [a], taskId: 't1' }))[0]!.used, undefined, 'a rejected post frees its photos')

    // 发过几千张也不能卡：事件循环每张都要喘口气
    const many = Array.from({ length: 400 }, (_, i) => ({ ...post, id: `m${i}`, state: 'published', photoPaths: Array(10).fill(b) }))
    await photoPicksService.sync(many)
    let worst = 0
    let last = performance.now()
    const tick = setInterval(() => { worst = Math.max(worst, performance.now() - last); last = performance.now() }, 5)
    const started = performance.now()
    await photoPicksService.check({ paths: Array(100).fill(c) })
    clearInterval(tick)
    console.log(`4000 posted × 100 photos: ${Math.round(performance.now() - started)} ms, longest pause ${Math.round(worst)} ms`)
    assert.ok(worst < 300)
    console.log('photo-picks smoke passed')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
