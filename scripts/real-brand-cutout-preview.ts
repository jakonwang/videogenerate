/**
 * 不花出图点数的预览：真实抠图（本地后台配的腾讯云）→ 摆到场景 → 加阴影，看商品是否原样。
 * 用法：npx tsx scripts/real-brand-cutout-preview.ts <输出目录> <场景图> <商品图目录...>
 * 会调一次看图（挑图、框商品位置），走本地后台配的平台
 */
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

async function main() {
  const [outArg, scene, ...images] = process.argv.slice(2)
  const outDir = path.resolve(outArg)
  await mkdir(outDir, { recursive: true })
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-brand-cut-'))
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path.resolve('services/cloud/data/cloud.sqlite'), { readOnly: true })
  const row = db.prepare("SELECT value FROM app_config WHERE key = 'software.managedSettings'").get() as { value: string }
  db.close()
  const { normalizeManagedSettings } = await import('../src/shared/cloud/managedSettings')
  const settings = normalizeManagedSettings(JSON.parse(row.value))
  const { createMatting } = await import('../services/cloud/src/sceneSwap/matting')
  const { setProductCutoutProvider, ensureProductCutout } = await import('../src/main/modules/live-photo/pasteReplace')
  const matting = createMatting({ settings: () => settings.matting })
  setProductCutoutProvider(async (input) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'videogen-cutout-'))
    await writeFile(path.join(dir, 'in'), Buffer.from(input.image, 'base64'))
    await matting.run(path.join(dir, 'in'), path.join(dir, 'mask.png'))
    return { mask: (await readFile(path.join(dir, 'mask.png'))).toString('base64') }
  })
  const { applyManagedSettings } = await import('../src/shared/cloud/managedSettings')
  const { normalizeCredentials } = await import('../src/main/modules/clone/credentials')
  const credentials = normalizeCredentials({ ...applyManagedSettings({}, settings), allowMockWhenNoKey: false } as any)
  const { generateChatCompletion } = await import('../src/main/modules/clone/unifiedChat')
  const { buildBrandFlatPickPrompt, parseBrandFlatPick } = await import('../src/shared/brandTemplates')
  const sharp = (await import('sharp')).default
  const { readdir } = await import('node:fs/promises')
  const { composeRealProduct, cropForCutout, cutoutLooksClean } = await import('../src/main/modules/brand-templates/realProduct')
  for (const [index, dir] of images.entries()) {
    const files = (await readdir(dir)).filter((name) => /\.(jpe?g|png|webp)$/i.test(name)).sort().map((name) => path.join(dir, name)).slice(0, 6)
    const chatImages = await Promise.all(files.map(async (file) => ({ mimeType: 'image/jpeg', base64: (await sharp(file).resize(1024, 1024, { fit: 'inside' }).jpeg({ quality: 88 }).toBuffer()).toString('base64') })))
    const reply: any = await generateChatCompletion({ credentials, system: 'You are a jewelry photo editor. Reply with JSON only.', prompt: buildBrandFlatPickPrompt(files.length), images: chatImages, timeoutMs: 90_000 } as any)
    const pick = parseBrandFlatPick(String(reply?.content || ''), files.length)
    console.log(index + 1, 'pick', pick.index >= 0 ? path.basename(files[pick.index]) : 'none', JSON.stringify(pick.box))
    if (pick.index < 0) continue
    const image = pick.box ? await cropForCutout(files[pick.index], pick.box, path.join(outDir, `${index + 1}-crop.png`)) : files[pick.index]
    const cut = await ensureProductCutout(image)
    console.log(index + 1, 'clean', await cutoutLooksClean(cut.path, 'bracelet'))
    for (const shot of ['cover', 'macro'] as const) await composeRealProduct({ scenePath: scene, cutoutPath: cut.path, shot, outputPath: path.join(outDir, `${index + 1}-${shot}.png`) })
  }
  console.log('ok', outDir)
}
main().catch((error) => {
  console.error(error)
  process.exit(1)
})
