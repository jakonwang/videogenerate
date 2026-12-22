import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { buildHitVideoPrompt, HIT_CAPTION_FALLBACK, HIT_CAPTIONS, hitCloseCrop, regionInCrop, hitCutPlan, parseHitCaptions, parseHitFacts, parseHitLocation } from '../src/shared/hitVideo'

/**
 * 爆款拍法：每条 3 段、只画两张图、比款式没过先重画再停下来等人挑、「戴上」等耳朵图、三段看完才剪、标了变款不剪。
 * 出图、看图、视频平台全是假的；视频文件和剪辑是真的。
 */
function shared() {
  assert.equal(parseHitFacts('不是 JSON'), null)
  assert.deepEqual(parseHitFacts('{"design":"silver hoop.","dark":true}'), { design: 'silver hoop', dark: true, hangs: false })
  const box = parseHitLocation('box', '{"earrings":[[500,400,560,440],[500,500,560,540]],"tray":[450,250,700,750]}', 9 / 16)!
  assert.equal(box.count, 2)
  assert.ok(Math.abs(box.drawnMm! - (0.06 / (0.5 * (9 / 16))) * 60) < 0.01)
  // 盒子斜拿：有前沿两个角就按那条边算，标得离谱就退回外框
  const slanted = parseHitLocation('box', '{"earrings":[[500,400,560,440],[500,500,560,540]],"tray":[450,250,700,750],"front":[[700,300],[700,700]]}', 9 / 16)!
  assert.ok(Math.abs(slanted.drawnMm! - (0.06 / (0.4 * (9 / 16))) * 60) < 0.01)
  const wrong = parseHitLocation('box', '{"earrings":[[500,400,560,440],[500,500,560,540]],"tray":[450,250,700,750],"front":[[700,300],[700,320]]}', 9 / 16)!
  assert.equal(wrong.drawnMm, box.drawnMm)
  assert.equal(parseHitLocation('touch', '{"earring":null}', 9 / 16), null)
  const total = (plan: ReturnType<typeof hitCutPlan>) => plan!.reduce((sum, part) => sum + part.length, 0)
  assert.equal(total(hitCutPlan()), 10.75)
  assert.ok(hitCutPlan({ touch: 3 })!.every((part) => part.key !== 'touch' || part.start + part.length <= 3), '后面变款的只用前面')
  assert.equal(hitCutPlan({ touch: 1 }), null)
  for (const region of [undefined, { x: 0.95, y: 0.95, width: 0.03, height: 0.03 }, { x: 0, y: 0, width: 0.03, height: 0.03 }]) {
    const crop = hitCloseCrop(1080, 1920, region)
    if (region?.x === 0) assert.ok(Object.values(regionInCrop(region, 1080, 1920, { left: 0, top: 0, width: 540, height: 960 })).every((n, i) => Math.abs(n - [0, 0, 0.06, 0.06][i]!) < 1e-9))
    assert.ok(crop.left >= 0 && crop.top >= 0 && crop.left + crop.width <= 1080 && crop.top + crop.height <= 1920)
  }
  assert.equal(parseHitCaptions('{"line1":"ok có","line2":""}'), null)
  for (const lines of Object.values(HIT_CAPTION_FALLBACK)) assert.deepEqual(parseHitCaptions(JSON.stringify({ line1: lines[0], line2: lines[1] })), lines)
  assert.ok(HIT_CAPTIONS.includes('none'))
  const facts = { design: 'hoop with a star', dark: false, hangs: true }
  assert.match(buildHitVideoPrompt('touch', facts), /UPPER part of the ear/, '带坠的手不碰耳垂')
  assert.match(buildHitVideoPrompt('touch', { ...facts, hangs: false }), /flicks the ear lobe/)
}

async function main() {
  shared()
  const root = await mkdtemp(path.join(os.tmpdir(), "videogen-hit-it's-"))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  const { productsRepo } = await import('../src/main/modules/products/repo')
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const cloneSqlite = await import('../src/main/modules/clone/sqlite')
  const livePhotoSqlite = await import('../src/main/modules/live-photo/sqlite')
  const { livePhotoService } = await import('../src/main/modules/live-photo/service')
  const { livePhotoRepo } = await import('../src/main/modules/live-photo/repo')
  const hit = await import('../src/main/modules/live-photo/hitVideo')
  const checks = await import('../src/main/modules/live-photo/finishedVideoCheck')
  const { mixLedger } = await import('../src/main/modules/mix-studio/insights')
  const { probeMedia } = await import('../src/main/modules/ffmpeg/probe')

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  async function waitFor<T>(label: string, read: () => Promise<T | null | undefined | false>, timeoutMs = 45_000): Promise<T> {
    const until = Date.now() + timeoutMs
    while (Date.now() < until) {
      const value = await read()
      if (value) return value as T
      await sleep(100)
    }
    throw new Error(`timed out: ${label}`)
  }

  const fixtures = path.join(root, 'fixtures')
  await mkdir(fixtures, { recursive: true })
  const productImage = path.join(fixtures, 'product.png')
  await sharp({ create: { width: 200, height: 200, channels: 3, background: '#dddddd' } }).png().toFile(productImage)
  const clip = path.join(fixtures, 'clip.mp4')
  execFileSync(String(ffmpegPath), ['-y', '-f', 'lavfi', '-i', 'testsrc=s=180x320:r=24:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip], { stdio: 'ignore' })

  const drawn: string[] = []
  let touchOk = [false, true]
  /** 第二张款式比过了，但素圈上多一块黑 */
  let blackOn = false
  hit.__setHitVideoDepsForTest({
    draw: async ({ prompt, outputPath }) => {
      if (!/jewelry box \(about/.test(prompt)) blackOn = drawn.filter((k) => k === 'touch').length === 1
      drawn.push(/jewelry box \(about/.test(prompt) ? 'box' : 'touch')
      await sharp({ create: { width: 540, height: 960, channels: 3, background: '#c89a80' } }).composite([{ input: await sharp({ create: { width: 12, height: 20, channels: 3, background: '#101010' } }).png().toBuffer(), left: 322, top: 402 }]).png().toFile(outputPath)
    },
    ask: async (_c, prompt) => {
      if (prompt.includes('"hangs"')) return '{"design":"small silver hoop with one bow","dark":false,"darkCount":0,"hangs":false}'
      if (prompt.includes('solid black')) return blackOn && !prompt.includes('jewelry box') ? '{"dark":[{"part":"hoop","box":[450,450,550,550]}]}' : '{"dark":[{"part":"guess","box":[10,10,60,60]}]}'
      if (prompt.includes('"earrings"')) return '{"earrings":[[500,400,545,430],[500,500,545,530]],"tray":[450,250,700,750]}'
      if (prompt.includes('"ear"')) return '{"earring":[420,600,440,615],"ear":[340,580,440,660]}'
      if (prompt.includes('line1')) return '{"line1":"Ủa sao xinh vậy ta: 100%","line2":"Nhỏ mà \'cưng\' ghê"}'
      throw new Error('unexpected question')
    },
    check: async ({ stillPaths }) => stillPaths.map((p) => (path.basename(p).startsWith('touch') ? { same: touchOk.shift() ?? true, reason: '圈上多了一块黑色' } : { same: true, reason: '一致' })) as any,
    targetMm: async () => 14,
  })

  const posts: any[] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url || input || '')
    if (url.startsWith('https://upload.qiniup.com')) return new Response(JSON.stringify({ key: `u/${Math.random()}.png` }), { status: 200 })
    if (url === 'https://5208.ai/v1/videos') {
      posts.push(typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body)
      return new Response(JSON.stringify({ id: `v${posts.length}`, status: 'queued' }), { status: 200 })
    }
    if (url.startsWith('https://5208.ai/v1/videos/')) return new Response(JSON.stringify({ id: 'v', status: 'completed', video_url: 'https://cdn.example.com/out.mp4' }), { status: 200 })
    if (url === 'https://cdn.example.com/out.mp4') return new Response(new Uint8Array(readFileSync(clip)), { status: 200, headers: { 'Content-Type': 'video/mp4' } })
    throw new Error(`unexpected fetch ${url}`)
  }) as typeof fetch

  try {
    await cloneRepo.setCredentials({
      grsaiApiKey: 'test-grs', grsaiHost: 'https://grsaiapi.com',
      xibapiHub: { enabled: true, baseUrl: 'https://5208.ai', apiKey: 'test-xib' },
      videoModelSwitches: { 'xibapi:omni_flash': true },
      qiniuAccessKey: 'ak', qiniuSecretKey: 'sk', qiniuBucket: 'b', qiniuDomain: 'https://cdn.example.com', qiniuUploadHost: 'https://upload.qiniup.com',
    } as any)
    const image = { id: 'img-1', productId: 'pending', filePath: productImage, fileName: 'product.png', fileSize: 1, createdAt: Date.now(), updatedAt: Date.now(), isCover: true }
    const product = await productsRepo.upsert({ name: 'Bow Earring', type: 'earring', images: [image], coverImagePath: productImage } as any)
    const ring = await productsRepo.upsert({ name: 'Ring', type: 'ring', images: [image], coverImagePath: productImage } as any)
    await assert.rejects(livePhotoService.createHitVideos({ productId: ring.id, who: 'female', count: 1 }), /只支持耳环/)
    await assert.rejects(livePhotoService.createHitVideos({ productId: product.id, who: 'female', count: 1, sizeMm: 900 }), /毫米/)

    let changed = ''
    checks.__setFinishedVideoCompareForTest(async (item) => {
      await sleep(item.shotGroup?.key === 'box' ? 600 : 50)
      return changed === item.shotGroup?.key ? { same: false, confidence: 0.95, reason: '变款' } : { same: true, confidence: 0.9, reason: '一致' }
    })
    const created = await livePhotoService.createHitVideos({ productId: product.id, who: 'female', count: 1, sizeMm: 12, caption: 'vi-VN' })
    assert.deepEqual(created.map((x) => x.shotGroup!.key), ['touch', 'box', 'puton'])
    assert.equal(((await productsRepo.list()).find((x) => x.id === product.id) as any).realSizeMm, 12, '真实高度记在商品上')
    const get = async (key: string) => (await livePhotoRepo.get(created.find((x) => x.shotGroup!.key === key)!.id))!
    const settled = (label: string, key: string, ok: (item: any) => boolean) => waitFor(label, async () => {
      const item = await get(key)
      if (item.packagingStatus === 'failed') throw new Error(`${key} failed: ${item.error}`)
      return ok(item) ? item : null
    })

    // 耳朵图两次都没过：停下来等人挑，不花视频钱；「戴上」跟着等
    const touch: any = await settled('touch waits for pick', 'touch', (x) => x.awaitingStillPick)
    assert.equal(touch.stillCandidates.length, 2, '自动重画一次')
    assert.match(touch.stillCandidates[0].check.reason, /黑色/)
    assert.equal(touch.stillCandidates[1].check.reason, '耳环上多了一块黑色，商品没有')
    assert.equal(touch.hitShot.sizeMm, 12)
    await settled('puton waits', 'puton', (x) => x.waitingShot && x.autoFlowStatus.paused)
    await settled('box done', 'box', (x) => x.packagingStatus === 'completed')
    assert.equal(posts.length, 1, '只有首饰盒那段出了视频')

    // 用户补一张：补完还是让用户挑
    await livePhotoService.regenerateStills({ id: touch.id })
    await settled('one more', 'touch', (x) => x.awaitingStillPick && x.stillCandidates.length === 3)
    const pick: any = await livePhotoService.getStillCandidates({ id: touch.id })
    assert.equal(pick.hit, true)
    assert.ok(pick.candidates[0].region)
    await livePhotoService.pickStill({ id: touch.id, index: 2 })
    await settled('touch done', 'touch', (x) => x.packagingStatus === 'completed')
    const puton: any = await settled('puton done', 'puton', (x) => x.packagingStatus === 'completed')
    assert.equal(puton.waitingShot, undefined)
    assert.deepEqual(drawn.sort(), ['box', 'touch', 'touch', 'touch'], '「戴上」不另外画图')
    assert.deepEqual(await sharp(puton.generatedStillPath).metadata().then((m) => [m.width, m.height]), [1080, 1920])
    assert.equal(posts.length, 3)
    assert.ok(posts.every((b) => b.model === 'omni_flash' && String(b.seconds) === '6'), JSON.stringify(posts[0]))
    assert.equal(new Set(posts.map((b) => b.prompt)).size, 3)
    assert.ok(posts.every((b) => b.prompt.includes('small silver hoop with one bow')))

    // 三段都看完才剪，只剪一条
    const cut: any = await settled('cut', 'touch', (x) => x.hitCut)
    await hit.waitHitCutsForTest()
    assert.ok((await get('box')).mixCheck && (await get('puton')).mixCheck)
    const media = await probeMedia(cut.hitCut.path)
    assert.ok(Math.abs(media.durationSec - 10.75) < 0.3, `时长 ${media.durationSec}`)
    assert.ok(media.hasAudio)
    let ledger = await mixLedger.list(product.id)
    assert.equal(ledger.length, 1)
    assert.equal(ledger[0].title, 'Ủa sao xinh vậy ta: 100%')
    if (process.env.HIT_KEEP) execFileSync(String(ffmpegPath), ['-y', '-ss', '1', '-i', cut.hitCut.path, '-frames:v', '1', process.env.HIT_KEEP], { stdio: 'ignore' })
    assert.equal(await hit.cutHitVideo(created[0].shotGroup!.id), cut.hitCut.path, '同一组素材不重复剪')

    // 重做一段变了款：不剪；用户说没问题，恢复后补剪一条
    changed = 'box'
    const boxId = (await get('box')).id
    await livePhotoService.retry({ id: boxId } as any)
    await settled('box excluded', 'box', (x) => x.mixExcluded === true)
    await sleep(300)
    await hit.waitHitCutsForTest()
    assert.equal((await mixLedger.list(product.id)).length, 1)
    const { mixPoolService } = await import('../src/main/modules/mix-pool/service')
    await mixPoolService.setLivePhotoMismatch(boxId, false)
    ledger = await waitFor('second cut', async () => { const list = await mixLedger.list(product.id); return list.length === 2 && list })
    await hit.waitHitCutsForTest()
    // 浅色内衬上数黑块：两颗黑星 + 一块黑反光 = 3，细小的自然反光不算
    const { countDarkBlobs } = await import('../src/main/modules/live-photo/hitVideo')
    const dot = (left: number, top: number, size: number) => ({ input: { create: { width: size, height: size, channels: 3 as const, background: '#101010' } }, left, top })
    const tray = path.join(root, 'tray.png')
    await sharp({ create: { width: 800, height: 800, channels: 3, background: '#e8e0d0' } }).composite([dot(200, 300, 60), dot(500, 300, 60), dot(505, 420, 50), dot(300, 500, 35)]).png().toFile(tray)
    assert.equal(await countDarkBlobs(tray, { x: 0.2, y: 0.3, width: 0.6, height: 0.4 }), 3)
    console.log('live photo hit video smoke test passed')
  } finally {
    await checks.waitFinishedVideoChecksForTest()
    await hit.waitHitCutsForTest()
    globalThis.fetch = originalFetch
    hit.__setHitVideoDepsForTest(null)
    checks.__setFinishedVideoCompareForTest(null)
    await livePhotoService.resetTestDependencies()
    livePhotoSqlite.closeLivePhotoSqlite()
    cloneSqlite.closeCloneSqlite()
    await sleep(100)
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().then(() => process.exit(0), (error) => {
  console.error(error)
  process.exit(1)
})
