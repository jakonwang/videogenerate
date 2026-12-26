/**
 * 照原片节奏切出来的短段：一闪坏帧先在同一条视频里挪开，不为它重拍；残片不改掉原来的字幕。
 * 假平台，不花钱。运行：npx tsx test/viral-short-cuts.smoke.ts
 */
import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const root = mkdtempSync(join(tmpdir(), 'viral-short-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const { viralShootService: service, setViralShootTestDependencies } = await import('../src/main/modules/viral-shoot/service')
  const { imageStock } = await import('../src/main/modules/viral-shoot/imageStock')
  const { viralJobStore } = await import('../src/main/modules/viral-shoot/jobStore')
  const reference = join(root, 'ref.mp4')
  writeFileSync(reference, 'video')
  let no = 0
  const submits: Array<{ id: string; action: string; startSec: number; endSec: number }> = []
  const looks: Array<{ action: string; needSec: number; tail?: boolean }> = []
  let verdict: (action: string, needSec: number, tail: boolean) => object
  let composed: any
  const engine = {
    readyProduct: async (product: object) => ({ product, photoSmall: false }), productFiles: async () => ['p.jpg'], productKit: async () => ({ images: ['p.jpg'], design: 'bow stud', mm: 12 }),
    checkCaptions: async ({ captions }: { captions: string[] }) => ({ ok: true, captions, reason: '' }), rewriteCaptions: async () => [], forgetKit: async () => undefined,
    checkImage: async () => ({ ok: true, reason: '', bottom: 0.6 }), videoModels: async () => ['m1', 'm2'],
    submitVideo: async ({ shot }: any) => { submits.push(shot); return `t${++no}` }, queryVideo: async () => ({ status: 'succeeded', url: 'u' }), download: async (_url: string, path: string) => writeFileSync(path, 'v'),
    checkVideo: async ({ action, needSec, videoPath, box }: any) => { const tail = videoPath.includes('_tail'); looks.push({ action, needSec, ...(tail ? { tail } : {}) }); if (tail) assert.equal(box, undefined); return verdict(action, needSec, tail) },
    compose: async (input: any) => { composed = input; writeFileSync(input.outPath, 'f') }, checkFinal: async () => [],
    // 平台按整秒给，最少 3 秒
    clipSeconds: async (path: string) => { if (path.includes('_tail')) return 4.1; const { startSec, endSec } = submits.findLast((one) => path.includes(one.id)) ?? { startSec: 0, endSec: 12 }; return Math.max(3, Math.ceil(endSec - startSec + 0.45)) },
  } as never
  const products = ['move', 'keep', 'bad', 'ruined', 'jump', 'jumpbad', 'brief', 'words', 'whole'].map((id) => ({ id, name: id, type: 'earring' })) as never
  setViralShootTestDependencies({ engine, listProducts: async () => products, pollMs: 1, redoGuard: async () => undefined, cutTail: async (path: string, _from: number, out: string) => copyFileSync(path, out) } as never)
  const shot = (setup: number, action: string, startSec: number, endSec: number) => ({ id: `o${startSec}`, setup, action, startSec, endSec, frameSec: startSec, framing: 'f', motion: 'm', faceVisible: false })
  const picture = async () => {
    const path = join(root, `p${++no}.png`)
    let state = no * 7919 + 1
    await sharp(Buffer.from(Array.from({ length: 108 }, () => (state = (state * 1103515245 + 12345) % 2147483648) % 256)), { raw: { width: 9, height: 12, channels: 1 } }).resize(90, 120, { kernel: 'nearest' }).png().toFile(path)
    return path
  }
  const until = async (id: string) => {
    for (let i = 0; i < 2000; i += 1) {
      const job = (await viralJobStore.read()).get(id)
      if (job && ['done', 'review', 'failed'].includes(job.status)) return structuredClone(job)
      await wait(5)
    }
    throw new Error('等不到')
  }
  const film = async (productId: string, shots: any[], captions = ['a']) => {
    submits.length = looks.length = 0
    const setups = [...new Set(shots.map((one) => one.setup))]
    const images = await Promise.all(setups.map(async (setup, index) => ({ shot: shots.find((one) => one.setup === setup), shots: shots.filter((one) => one.setup === setup), ...(index ? {} : { opening: true as const }), path: await picture() })))
    const added = await imageStock.add({ batchId: productId, productId, productName: productId, kind: 'earring', card: { suitable: true, reason: '', summary: '', person: productId, room: productId, shots: [], captions } as never, images, referencePath: reference })
    await imageStock.judge(added[0]!.groupId, { images: Object.fromEntries(added.map((image) => [image.id, { ok: true }])), samePlace: true })
    return await until((await service.create({ productId, autoStart: true, stock: { dailyCount: 60 } } as never)).id)
  }
  const good = { same: true, confidence: 0.9, reason: '' }
  const glitch = [{ from: 0.5, to: 0.75 }]
  const reel = () => [shot(1, 'worn', 0, 5), shot(2, 'tray', 5, 5.8)]
  const trayClips = () => composed.clips.filter((clip: any) => clip.path.includes('s2')).map((clip: any) => [clip.from, clip.to].map((sec: number) => Math.round(sec * 100) / 100))

  // 0.8 秒的段中间一闪：整条再看一遍，合格就挪到后面，一秒不少，不重拍
  verdict = (action) => (action === 'tray' ? { ...good, cuts: glitch } : good)
  let job = await film('move', reel())
  assert.equal(job.status, 'done', JSON.stringify(job))
  assert.equal(submits.length, 2)
  assert.deepEqual(looks.filter((one) => one.action === 'tray').map((one) => Math.round(one.needSec * 100) / 100), [0.83, 2.5])
  assert.deepEqual(trayClips(), [[0.75, 1.58]])

  // 后面不能用：不挪；剪完还剩六成以上，照用，也不重拍、不一直重查
  verdict = (action, needSec) => (action === 'tray' ? (needSec > 1 ? { same: false, confidence: 0.9, reason: '后面变了', goodUntilSec: 1.5 } : { ...good, cuts: [{ from: 0.35, to: 0.55 }] }) : good)
  job = await film('keep', reel())
  assert.equal(job.status, 'done', JSON.stringify([job.error, job.problems]))
  assert.deepEqual([submits.length, looks.filter((one) => one.action === 'tray').length], [2, 2])
  assert.deepEqual(trayClips(), [[0.55, 1.13]])

  // 真剩不下多少的，照旧重拍
  let trays = 0
  verdict = (action, needSec) => (action !== 'tray' ? good : needSec > 1 ? { same: false, confidence: 0.9, reason: '后面变了', goodUntilSec: 1.1 } : { ...good, cuts: trays++ ? undefined : [{ from: 0.3, to: 0.9 }] })
  job = await film('bad', reel())
  assert.equal(job.status, 'done', JSON.stringify([job.error, job.problems]))
  assert.equal(submits.filter((one) => one.action === 'tray').length, 2)

  // 坏了一大半：后面就算是好的也不挪，照旧重拍，也不多查一遍
  trays = 0
  verdict = (action) => (action !== 'tray' ? good : { ...good, cuts: trays++ ? undefined : [{ from: 0.3, to: 0.9 }] })
  job = await film('ruined', reel())
  assert.equal(job.status, 'done', job.error)
  assert.deepEqual([submits, looks].map((list) => list.filter((one) => one.action === 'tray').length), [2, 2])

  // 拍到 2.7 秒自己跳到另一个角度：两半都查过就都用，不重拍，够 6 秒
  const jumped = { same: false, confidence: 0.9, reason: '中途突然换成了另一个画面', goodUntilSec: 2.567 }
  verdict = (_action, _needSec, tail) => (tail ? good : jumped)
  const seconds = () => composed.clips.reduce((sum: number, clip: any) => sum + clip.to - clip.from, 0)
  job = await film('jump', [shot(1, 'touch', 0, 6)])
  assert.equal(job.status, 'done', JSON.stringify([job.error, job.problems]))
  assert.deepEqual([submits.length, composed.clips.map((clip: any) => clip.path.includes('_tail'))], [1, [false, true]])
  assert.ok(seconds() >= 5.7, String(seconds()))
  assert.ok(composed.clips[0].to <= 2.3, '跳的那一下不在里面')

  // 后半不是同一件：两半不能拼，只剩 2.2 秒，不算做成
  verdict = (_action, _needSec, tail) => (tail ? { same: false, confidence: 0.9, reason: '变款', goodUntilSec: 1 } : jumped)
  job = await film('jumpbad', [shot(1, 'touch', 0, 6)])
  assert.deepEqual([job.status, job.partial], ['failed', true])
  assert.match(job.error!, /成片不完整/)

  // 过了七成、但不到 6 秒：给人看，不算合格
  verdict = () => ({ same: false, confidence: 0.9, reason: '后面变了', goodUntilSec: 5 })
  job = await film('brief', [shot(1, 'touch', 0, 6)])
  assert.equal(job.status, 'review')
  assert.match(job.problems!.join(), /成片只有 4\.\d 秒，不到 6 秒/)

  // 手拿那段没拍成：残片用通用句，拍法卡里的原句还在；补齐以后用回原句
  const words = ['Xòe tay thấy sao']
  verdict = (action) => (action === 'pair' ? { same: false, confidence: 0.9, reason: '坏', goodUntilSec: 0.1 } : good)
  job = await film('words', [shot(1, 'worn', 0, 3), shot(2, 'pair', 3, 9)], words)
  assert.deepEqual([job.status, job.partial, job.card!.captions, job.captionCheck!.result], ['failed', true, words, 'kept'])
  assert.notDeepEqual(composed.captions, words)
  verdict = () => good
  await service.retry(job.id)
  await wait(50)
  job = await until(job.id)
  assert.deepEqual([job.status, composed.captions, job.card!.captions], ['done', words, words], JSON.stringify([job.error, job.problems]))

  // 整条够长、只是少了手拿那一小段：成片就是这样了，字幕和核对记录一起改，原句留着
  verdict = (action) => (action === 'pair' ? { same: false, confidence: 0.9, reason: '坏', goodUntilSec: 0.1 } : good)
  job = await film('whole', [shot(1, 'worn', 0, 8), shot(2, 'pair', 8, 9)], words)
  assert.notEqual(job.status, 'failed', JSON.stringify([job.error, job.problems]))
  assert.deepEqual(job.card!.captions, composed.captions)
  assert.notDeepEqual(composed.captions, words)
  assert.deepEqual([job.captionCheck!.result, job.captionCheck!.original], ['rewritten', words])
}

main().then(() => { console.log('viral-short-cuts smoke OK'); rmSync(root, { recursive: true, force: true }); process.exit(0) }, (error) => { console.error(error); rmSync(root, { recursive: true, force: true }); process.exit(1) })
