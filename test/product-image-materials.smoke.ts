import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readdir, rm, writeFile, copyFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-product-image-materials-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })

  try {
    const { productImageMaterialsRepo } = await import('../src/main/modules/product-image-materials/repo')
    const { productImageMaterialsService, __productImageMaterialsTestUtils } = await import('../src/main/modules/product-image-materials/service')
    const { productsRepo } = await import('../src/main/modules/products/repo')
    const { videoParserDownloadRepo } = await import('../src/main/modules/video-parser-download/repo')
    const { closeCloneSqlite } = await import('../src/main/modules/clone/sqlite')

    async function waitForBatchDone(batchId: string, timeoutMs = 5000) {
      const startedAt = Date.now()
      while (Date.now() - startedAt < timeoutMs) {
        const batch = await productImageMaterialsRepo.getBatch('desktop-local', batchId)
        if (!batch) throw new Error('Batch disappeared during test')
        if (batch.status === 'completed' || batch.status === 'partial_failed' || batch.status === 'failed') {
          return batch
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      throw new Error(`Timed out waiting for batch ${batchId}`)
    }

    const product = await productsRepo.upsert({
      name: 'Ring Product',
      type: 'ring',
    } as any)

    assert.equal(__productImageMaterialsTestUtils.inferCategoryFromProductType('ring'), 'ring')
    assert.equal(
      __productImageMaterialsTestUtils.computeFrameTimeSec({ startSec: 0, endSec: 3, durationSec: 3 }),
      1.5,
    )
    assert.equal(
      __productImageMaterialsTestUtils.computeFrameTimeSec({ startSec: 0, endSec: 0.4, durationSec: 0.4 }),
      null,
    )

    const fixtureDir = path.join(root, 'fixtures')
    await mkdir(fixtureDir, { recursive: true })
    const sourceVideoPath = path.join(fixtureDir, 'source.mp4')
    await writeFile(sourceVideoPath, 'mock-source-video', 'utf-8')

    productImageMaterialsService.setTestDependencies({
      detectVideoSegments: async () => [
        { startSec: 0, endSec: 3, durationSec: 3 },
        { startSec: 3, endSec: 3.4, durationSec: 0.4 },
      ],
      probeMedia: async () => ({
        durationSec: 3.4,
        hasAudio: false,
      } as any),
      runFfmpeg: async (input: { args: string[] }) => {
        const outPath = String(input.args[input.args.length - 1] || '').trim()
        await mkdir(path.dirname(outPath), { recursive: true })
        await writeFile(outPath, `mock-frame:${path.basename(outPath)}`, 'utf-8')
      },
      generateThumbnailJpg: async (input: { filePath: string }) => {
        const thumbnailPath = `${input.filePath}.thumb.jpg`
        await writeFile(thumbnailPath, 'mock-thumb', 'utf-8')
        return thumbnailPath
      },
      toPublicUrlViaQiniu: async (_credentials: unknown, filePath: string) => `https://example.com/${path.basename(filePath)}` as any,
      generateVariantImage: async (input: { credentials: any; imagePaths: string[]; outDir: string; filePrefix: string }) => {
        assert.equal(input.credentials.imageProviderPrimary, 'openai')
        assert.equal(input.credentials.openaiImageModel, 'gpt-image-1')
        assert.deepEqual(input.imagePaths.length, 1)
        const outputPath = path.join(input.outDir, `${input.filePrefix}.png`)
        await mkdir(path.dirname(outputPath), { recursive: true })
        await writeFile(outputPath, 'mock-derived-image', 'utf-8')
        return outputPath
      },
    })

    const { cloneRepo } = await import('../src/main/modules/clone/repo')
    await cloneRepo.setCredentials({
      imageProviderPrimary: 'openai',
      openaiApiKey: 'test-openai-key',
      openaiImageModel: 'gpt-image-1',
    } as any)

    const createdBatch = await productImageMaterialsService.createBatch({
      userId: 'desktop-local',
      category: 'ring',
      sourceVideoPaths: [sourceVideoPath],
    })
    const finishedBatch = await waitForBatchDone(createdBatch.id)
    assert.equal(finishedBatch.status, 'completed')
    assert.equal(finishedBatch.generatedImageCount, 1)
    assert.equal(finishedBatch.sourceItems[0]?.generatedCount, 1)
    assert.equal(finishedBatch.sourceItems[0]?.skippedCount, 1)

    const createdMaterials = await productImageMaterialsRepo.listMaterials('desktop-local', { category: 'ring' })
    assert.ok(createdMaterials.some((item) => existsSync(item.localImagePath)))

    await videoParserDownloadRepo.upsertItem({
      id: 'parser-video-1',
      userId: 'desktop-local',
      shareUrl: 'https://www.tiktok.com/@demo/video/parser-1',
      videoId: 'parser-1',
      platform: 'tiktok',
      title: 'Parser video',
      localVideoPath: await (async () => {
        const outputRoot = path.join(process.cwd(), 'test', 'automation_output')
        const queue = [outputRoot]
        while (queue.length) {
          const current = queue.shift()!
          let entries: any[] = []
          try {
            entries = await readdir(current, { withFileTypes: true })
          } catch {
            continue
          }
          for (const entry of entries) {
            const entryPath = path.join(current, entry.name)
            if (entry.isDirectory()) queue.push(entryPath)
            else if (/\.mp4$/i.test(entry.name)) {
              const target = path.join(fixtureDir, 'parser-source.mp4')
              await copyFile(entryPath, target)
              return target
            }
          }
        }
        throw new Error('No playable mp4 fixture found')
      })(),
      thumbnailPath: `${sourceVideoPath}.jpg`,
      status: 'completed',
      usedStatus: 'unused',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    } as any)

    const parserBatch = await productImageMaterialsService.createBatch({
      userId: 'desktop-local',
      category: 'ring',
      sourceVideoPaths: [],
      parserVideoIds: ['parser-video-1'],
    })
    const finishedParserBatch = await waitForBatchDone(parserBatch.id)
    assert.equal(finishedParserBatch.status, 'completed')
    assert.equal(finishedParserBatch.sourceItems[0]?.parserVideoId, 'parser-video-1')
    const parserVideoRecord = await videoParserDownloadRepo.getItem('desktop-local', 'parser-video-1')
    assert.equal(parserVideoRecord?.usedStatus, 'used')

    await productImageMaterialsRepo.upsertMaterial({
      id: 'mat-1',
      userId: 'desktop-local',
      batchId: 'batch-1',
      category: 'ring',
      sourceVideoPath: 'D:/video-1.mp4',
      sourceVideoName: 'video-1.mp4',
      segmentIndex: 0,
      segmentPath: 'D:/segments/part_001.mp4',
      frameTimeSec: 1.5,
      localImagePath: 'D:/frames/frame-1.jpg',
      qiniuUrl: 'https://example.com/frame-1.jpg',
      usageStatus: 'unused',
      boundProductId: product.id,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })

    await productImageMaterialsRepo.upsertMaterial({
      id: 'mat-2',
      userId: 'desktop-local',
      batchId: 'batch-1',
      category: 'ring',
      sourceVideoPath: 'D:/video-2.mp4',
      sourceVideoName: 'video-2.mp4',
      segmentIndex: 1,
      segmentPath: 'D:/segments/part_002.mp4',
      frameTimeSec: 1.2,
      localImagePath: 'D:/frames/frame-2.jpg',
      qiniuUrl: 'https://example.com/frame-2.jpg',
      usageStatus: 'unused',
      createdAt: Date.now() - 1000,
      updatedAt: Date.now() - 1000,
    })

    const variantResult = await productImageMaterialsService.createBackgroundVariants({
      userId: 'desktop-local',
      materialIds: ['mat-2'],
      variantCount: 1,
    })
    assert.equal(variantResult.count, 1)
    const derivedMaterials = await productImageMaterialsRepo.listMaterials('desktop-local')
    const derived = derivedMaterials.find((item) => item.derivedFromMaterialId === 'mat-2')
    assert.ok(derived)
    assert.ok(existsSync(derived.localImagePath))
    assert.ok(derived.localImagePath.includes('managed-assets'))

    const promptVersions = await productImageMaterialsService.listPromptVersions()
    assert.equal(promptVersions.length, 1)
    assert.match(promptVersions[0]!.prompt, /\{scene\}/)
    const shared = await import('../src/shared/imageMaterials')
    const drawn = Array.from({ length: shared.BACKGROUND_VARIANT_SCENES.length }, () => shared.buildImageVariantPrompt({ category: 'ring', template: promptVersions[0]!.prompt }))
    assert.ok(drawn.every((text) => !text.includes('{scene}')))
    assert.ok(new Set(drawn).size >= drawn.length - 2, 'scenes do not repeat until all are used')
    assert.equal(shared.buildImageVariantPrompt({ category: 'ring', template: 'Beach only.' }), 'Beach only. Product category: ring.')
    assert.equal(shared.upgradeDerivedPrompt({ name: 'Mine', prompt: 'Dark cafe' }).prompt, 'Dark cafe')
    const copiedPrompt = await productImageMaterialsService.savePromptVersion({ name: 'Custom Cafe', prompt: 'Dark cafe, exact jewelry.' })
    assert.equal(copiedPrompt.version, 2)
    await productImageMaterialsService.activatePromptVersion(copiedPrompt.id)
    assert.equal((await productImageMaterialsService.listPromptVersions()).find((item) => item.active)?.id, copiedPrompt.id)
    const rolledBackPrompt = await productImageMaterialsService.rollbackPromptVersion(promptVersions[0]!.id)
    assert.equal(rolledBackPrompt.active, true)
    assert.equal(rolledBackPrompt.prompt, promptVersions[0]!.prompt)

    const uploadedImagePath = path.join(fixtureDir, 'uploaded-product.png')
    await writeFile(uploadedImagePath, 'uploaded-product-image', 'utf-8')
    const imageVariants = await productImageMaterialsService.createImageVariants({
      userId: 'desktop-local',
      sourceImagePath: uploadedImagePath,
      category: 'ring',
      variantCount: 7,
      prompt: 'Dark cafe, keep ring unchanged.',
    })
    assert.equal(imageVariants.count, 6)
    const imageDerived = await productImageMaterialsRepo.listMaterials('desktop-local')
    const uploadedDerived = imageDerived.filter((item) => item.sourceVideoName === 'uploaded-product.png' && item.materialOrigin === 'derived')
    assert.equal(uploadedDerived.length, 6)
    assert.ok(uploadedDerived.every((item) => item.sourceVideoPath === '' && !item.derivedFromMaterialId))
    await assert.rejects(
      productImageMaterialsService.createImageVariants({
        userId: 'desktop-local', sourceImagePath: path.join(fixtureDir, 'missing.png'), category: 'ring', variantCount: 1,
      }),
      /Source image file does not exist/,
    )

    // （为 Hermes 列素材选项的接口随 Hermes 在 v5.0.125 一起删除了）
    await productImageMaterialsService.markMaterialUsed('mat-1')
    const updated = await productImageMaterialsRepo.getMaterial('desktop-local', 'mat-1')
    assert.equal(updated?.usageStatus, 'used')

    const frameDeleteA = path.join(fixtureDir, 'delete-a.jpg')
    const frameDeleteB = path.join(fixtureDir, 'delete-b.jpg')
    await writeFile(frameDeleteA, 'delete-a', 'utf-8')
    await writeFile(frameDeleteB, 'delete-b', 'utf-8')

    await productImageMaterialsRepo.upsertMaterial({
      id: 'mat-delete-1',
      userId: 'desktop-local',
      batchId: 'batch-delete',
      category: 'ring',
      sourceVideoPath: 'D:/video-3.mp4',
      sourceVideoName: 'video-3.mp4',
      segmentIndex: 0,
      segmentPath: '',
      frameTimeSec: 0.8,
      localImagePath: frameDeleteA,
      qiniuUrl: 'https://example.com/delete-a.jpg',
      usageStatus: 'unused',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })

    await productImageMaterialsRepo.upsertMaterial({
      id: 'mat-delete-2',
      userId: 'desktop-local',
      batchId: 'batch-delete',
      category: 'ring',
      sourceVideoPath: 'D:/video-4.mp4',
      sourceVideoName: 'video-4.mp4',
      segmentIndex: 1,
      segmentPath: '',
      frameTimeSec: 1.1,
      localImagePath: frameDeleteB,
      qiniuUrl: 'https://example.com/delete-b.jpg',
      usageStatus: 'unused',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })

    const deleted = await productImageMaterialsService.deleteMaterials({
      userId: 'desktop-local',
      materialIds: ['mat-delete-1', 'mat-delete-2'],
    })
    assert.equal(deleted.count, 2)
    assert.equal(await productImageMaterialsRepo.getMaterial('desktop-local', 'mat-delete-1'), null)
    assert.equal(await productImageMaterialsRepo.getMaterial('desktop-local', 'mat-delete-2'), null)
    assert.ok(deleted.ids.includes('mat-delete-1'))
    assert.ok(deleted.ids.includes('mat-delete-2'))

    const frameDeleteAny = path.join(fixtureDir, 'delete-any.jpg')
    await writeFile(frameDeleteAny, 'delete-any', 'utf-8')
    await productImageMaterialsRepo.upsertMaterial({
      id: 'mat-delete-any',
      userId: 'desktop-other',
      batchId: 'batch-delete-any',
      category: 'ring',
      sourceVideoPath: 'D:/video-5.mp4',
      sourceVideoName: 'video-5.mp4',
      segmentIndex: 0,
      segmentPath: '',
      frameTimeSec: 0.9,
      localImagePath: frameDeleteAny,
      qiniuUrl: 'https://example.com/delete-any.jpg',
      usageStatus: 'unused',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })

    const deletedAny = await productImageMaterialsService.deleteMaterialAny('mat-delete-any')
    assert.equal(deletedAny.ok, true)
    assert.equal(await productImageMaterialsRepo.getMaterialAny('mat-delete-any'), null)
    assert.ok(deletedAny.id === 'mat-delete-any')

    // 删掉的换景图要记下来，之后从云端轮询导入时跳过，不能删了又冒出来
    const swapFrame = path.join(fixtureDir, 'scene-swap.jpg')
    await writeFile(swapFrame, 'scene-swap', 'utf-8')
    await productImageMaterialsRepo.upsertMaterial({
      id: 'mat-scene-swap',
      userId: 'desktop-local',
      batchId: 'scene-swap',
      category: 'ring',
      sourceVideoPath: '',
      sourceVideoName: 'swap.jpg',
      segmentIndex: 0,
      segmentPath: '',
      frameTimeSec: 0,
      localImagePath: swapFrame,
      qiniuUrl: 'https://example.com/scene-swap.jpg',
      materialOrigin: 'derived',
      sceneSwapItemId: 'swap-item-1',
      usageStatus: 'unused',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
    assert.equal((await productImageMaterialsRepo.listDeletedSceneSwapItemIds()).has('swap-item-1'), false)
    await productImageMaterialsService.deleteMaterials({ userId: 'desktop-local', materialIds: ['mat-scene-swap'] })
    assert.equal((await productImageMaterialsRepo.listDeletedSceneSwapItemIds()).has('swap-item-1'), true)
    // 导入同一张换景结果：直接跳过，不去读云端缓存，也不进库
    const reimport = await productImageMaterialsService.importSceneResults({
      userId: 'desktop-local',
      items: [{ key: 'swap-item-1', fileId: 'file-1', sourceName: 'swap.jpg', category: 'ring' }],
    })
    assert.equal(reimport.count, 0)
    assert.equal((await productImageMaterialsRepo.listMaterials('desktop-local')).some((item) => item.sceneSwapItemId === 'swap-item-1'), false)

    console.log('product image materials smoke test passed')
    closeCloneSqlite()
  } finally {
    const { productImageMaterialsService } = await import('../src/main/modules/product-image-materials/service')
    const { closeCloneSqlite } = await import('../src/main/modules/clone/sqlite')
    productImageMaterialsService.resetTestDependencies()
    closeCloneSqlite()
    delete process.env.VIDEOGENERATE_DATA_DIR
    await rm(root, { recursive: true, force: true })
  }
}

void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
