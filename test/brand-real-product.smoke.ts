import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { composeRealProduct, pasteRealBack, placementBox, realPlacement } from '../src/main/modules/brand-templates/realProduct'
import { buildBrandCheckPrompt, parseBrandFlatPick } from '../src/shared/brandTemplates'

async function main() {
  // ---- 纯函数
  const cover = realPlacement('cover', { width: 1000, height: 500 }, 1000)
  assert.ok(cover.width <= 700 && cover.height <= 500 && cover.top > 260, 'cover leaves room for the brand text on top')
  const macro = realPlacement('macro', { width: 1000, height: 500 }, 1000)
  assert.ok(macro.width > cover.width, 'detail shot is closer')
  const box = placementBox(macro, 1000)
  assert.ok(box.x >= 0 && box.x + box.w <= 1 + 1e-9, 'box stays inside')
  assert.equal(parseBrandFlatPick('```json\n{"best": 2}\n```', 3).index, 1)
  assert.equal(parseBrandFlatPick('{"best": 0, "box": [1, 2, 300, 400]}', 3).index, -1)
  assert.equal(parseBrandFlatPick('{"best": 7}', 3).index, -1)
  assert.deepEqual(parseBrandFlatPick('{"best": 1, "box": [100, 200, 600, 800]}', 3).box, { x: 0.2, y: 0.1, w: 0.6000000000000001, h: 0.5 })
  const check = buildBrandCheckPrompt(['wear'], undefined, 3)
  assert.ok(check.includes('Images 1-3') && check.includes('Image 4: "wear"') && check.includes('ANY of the real product photos'), 'check sees every reference photo')
  assert.ok(buildBrandCheckPrompt(['wear']).includes('Image 2: "wear"'))

  const root = await mkdtemp(path.join(os.tmpdir(), 'videogenerate-brand-real-'))
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    // 透明底的「商品」：一条亮色横条
    const cut = path.join(root, 'cut.png')
    await sharp({ create: { width: 400, height: 120, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: await sharp({ create: { width: 360, height: 60, channels: 4, background: { r: 230, g: 235, b: 245, alpha: 1 } } }).png().toBuffer(), left: 20, top: 30 }])
      .png()
      .toFile(cut)
    const scene = path.join(root, 'scene.png')
    await sharp({ create: { width: 800, height: 800, channels: 3, background: '#4a1528' } }).png().toFile(scene)

    const composed = path.join(root, 'composed.png')
    const placed = await composeRealProduct({ scenePath: scene, cutoutPath: cut, shot: 'cover', outputPath: composed, size: 512 })
    const meta = await sharp(composed).metadata()
    assert.deepEqual([meta.width, meta.height], [512, 512])
    // 商品下面有阴影：比背景暗
    const below = await sharp(await sharp(composed).extract({ left: 250, top: placed.place.top + placed.place.height - 26, width: 10, height: 6 }).png().toBuffer()).stats()
    assert.ok(below.channels[0].mean < 0x4a, 'shadow under the product')

    // AI 融合后商品没挪：贴回真实像素
    const fusedSame = path.join(root, 'fused-same.png')
    await sharp(composed).modulate({ brightness: 0.92 }).resize(1024, 1024).png().toFile(fusedSame)
    const out = path.join(root, 'out.png')
    const same = await pasteRealBack({ fusedPath: fusedSame, composedPath: composed, productLayer: placed.productLayer, canvasAlpha: placed.canvasAlpha, size: placed.size, outputPath: out })
    assert.equal(same.pasted, true)
    const center = await sharp(out).extract({ left: 256, top: Math.round(placed.place.top + placed.place.height / 2), width: 1, height: 1 }).raw().toBuffer()
    assert.ok(center[0] >= 225, 'product pixels are the real ones')

    // AI 把商品挪走了：不贴回（会出两层）
    const fusedMoved = path.join(root, 'fused-moved.png')
    await sharp(scene).resize(512, 512).png().toFile(fusedMoved)
    const moved = await pasteRealBack({ fusedPath: fusedMoved, composedPath: composed, productLayer: placed.productLayer, canvasAlpha: placed.canvasAlpha, size: placed.size, outputPath: path.join(root, 'moved.png') })
    assert.equal(moved.pasted, false)

    // 抠出来是实心一整块（相框也抠进来了）不算干净；镂空的手链算干净
    const block = path.join(root, 'block.png')
    await sharp({ create: { width: 200, height: 200, channels: 4, background: { r: 200, g: 200, b: 200, alpha: 1 } } }).png().toFile(block)
    const { cropForCutout, cutoutLooksClean } = await import('../src/main/modules/brand-templates/realProduct')
    assert.equal(await cutoutLooksClean(block, 'bracelet'), false)
    assert.equal(await cutoutLooksClean(cut, 'bracelet'), true)
    const cropped = await cropForCutout(scene, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, path.join(root, 'crop.png'))
    assert.deepEqual([(await sharp(cropped).metadata()).width], [464])

    // ---- 整条流程：首图 / 细节图贴真实商品，佩戴图不合格自动重画
    const { brandTemplatesService: service, setBrandTemplatesTestDependencies } = await import('../src/main/modules/brand-templates/service')
    const photo = path.join(root, 'photo.png')
    await sharp({ create: { width: 600, height: 600, channels: 3, background: '#eee' } }).png().toFile(photo)
    const images: Array<{ prompt: string; platformOnly?: boolean; redraw?: boolean }> = []
    let wearChecks = 0
    let picks = 0
    setBrandTemplatesTestDependencies({
      credentials: async () => ({}),
      brandName: async () => 'LUMÉE',
      canPaste: async () => true,
      cutout: async () => ({ path: cut }),
      chat: async ({ prompt }) => {
        if (/best for cutting the product out/.test(prompt)) {
          picks += 1
          return { content: '{"best": 1, "box": [100, 100, 900, 900]}' }
        }
        if (/must show the SAME product/.test(prompt)) {
          const keys = [...prompt.matchAll(/: "([^"]+)"/g)].map((match) => match[1])
          const verdict: Record<string, unknown> = {}
          for (const key of keys) verdict[key] = key === 'wear' ? (wearChecks++ < 1 ? { same: false, note: '链子断了' } : { same: true }) : { same: true }
          return { content: JSON.stringify(verdict) }
        }
        return { content: JSON.stringify({ refs: [1, 2], category: 'bracelet', subject: 'silver bracelet', name: 'Lắc tay', moodTitle: 'a', moodText: 'b', craftTitle: 'c', craftText: 'd', specs: [] }) }
      },
      image: async ({ prompt, outputPath, platformOnly, redraw }) => {
        images.push({ prompt, platformOnly, redraw })
        await mkdir(path.dirname(outputPath), { recursive: true })
        const source = /placed onto the scene by hand/.test(prompt) ? prompt && outputPath.replace(/-fuse\.png$/, '-paste.png') : ''
        if (source && existsSync(source)) await sharp(source).png().toFile(outputPath)
        else await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#4a1528' } }).png().toFile(outputPath)
      },
    })
    await service.saveKit({ brandName: 'LUMÉE' })
    await service.create({ items: [{ imagePaths: [photo, photo], name: 'x' }], templateIds: ['burgundy'], shots: ['cover', 'wear', 'macro'] })
    await service.idle()
    const item = (await service.state()).items[0]
    assert.equal(picks, 1, 'the flat photo is picked once for both shots')
    assert.ok(item.shots['cover:burgundy'].real && item.shots.macro.real, 'cover and detail use the real product')
    assert.ok(item.shots['cover:burgundy'].box, 'layout knows where the product is')
    assert.equal(images.filter((entry) => /empty set/i.test(entry.prompt)).length, 1, 'the empty scene is made once and reused')
    assert.ok(images.filter((entry) => /placed onto the scene by hand/.test(entry.prompt)).every((entry) => entry.platformOnly), 'fusion goes to the platform')
    assert.equal(item.shots.wear.tries, 1, 'wear was redrawn once')
    assert.ok(images.every((entry) => !entry.redraw), 'a photo with a hand is redrawn by the same model')
    assert.equal(item.shots.wear.check, 'ok')
    assert.equal(item.status, 'done')
    // 内置模板的空场景存起来了，下次不再出
    assert.ok(existsSync(path.join(root, 'brand-templates', 'scenes', 'builtin-burgundy.png')))
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().then(() => console.log('brand-real-product ok'), (error) => {
  console.error(error)
  process.exit(1)
})
