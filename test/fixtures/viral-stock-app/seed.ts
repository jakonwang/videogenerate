/**
 * 两款耳环（各有一张清楚的商品图）、12 条出过单的投放视频和它们已经下载好的参考文件。
 * CLI：VIDEOGENERATE_DATA_DIR=<目录> tsx test/fixtures/viral-stock-app/seed.ts
 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime, getAppPaths } from '../../../src/main/lib/paths'

const DAY = 86_400_000

async function main() {
  const dataDir = process.env.VIDEOGENERATE_DATA_DIR
  if (!dataDir) throw new Error('VIDEOGENERATE_DATA_DIR is required')
  configureAppPathRuntime({ dataDir, userDataDir: process.env.VIDEOGENERATE_USER_DATA_DIR || dataDir })
  const media = join(dataDir, 'seed-media')
  await Promise.all([media, getAppPaths().dbDir].map((dir) => mkdir(dir, { recursive: true })))
  const { runFfmpeg } = await import('../../../src/main/modules/ffmpeg/runner')
  const reference = join(media, 'reference.mp4')
  await runFfmpeg({ args: ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=540x960:rate=24:duration=12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', reference] })

  const { productsRepo } = await import('../../../src/main/modules/products/repo')
  const products = []
  for (const [index, name] of ['E2E-A 珍珠耳环', 'E2E-B 珍珠耳环'].entries()) {
    // 文件名带空格和中文：真商品图常这样
    const cover = join(media, `商品 图 ${index + 1}.png`)
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><rect width="900" height="900" fill="#f4f1ec"/><g fill="none" stroke="#c99a2e" stroke-width="26"><circle cx="300" cy="330" r="110"/><circle cx="600" cy="330" r="110"/></g><g fill="${index ? '#e6a5b4' : '#fffdf5'}" stroke="#b9a98a" stroke-width="5"><circle cx="300" cy="530" r="72"/><circle cx="600" cy="530" r="72"/></g></svg>`)).png().toFile(cover)
    const product = await productsRepo.upsert({ name, type: 'earring', coverImagePath: cover, images: [{ filePath: cover }] } as never)
    // 新建时不收链接编号，要再存一次
    await productsRepo.upsert({ id: product.id, name, type: 'earring', tiktokProductIds: [`90000${index + 1}`] } as never)
    products.push({ id: product.id, name, coverImagePath: product.coverImagePath })
  }

  const now = Date.now()
  const { gmvMaxRepo, closeGmvMaxSqlite } = await import('../../../src/main/modules/tiktok-gmv-max/sqlite')
  const { videoParserDownloadRepo } = await import('../../../src/main/modules/video-parser-download/repo')
  for (let i = 0; i < 12; i += 1) {
    const creativeId = String(7_400_000_000_000 + i)
    const productId = `90000${(i % 2) + 1}`
    const statDate = new Date(now - 2 * DAY).toISOString().slice(0, 10)
    gmvMaxRepo.saveCreativeMetric({
      id: `${creativeId}:${productId}:${statDate}`, campaignId: 'camp-1', storeId: 'store-1', creativeId, itemGroupId: productId, creativeName: `爆款 ${i + 1}`,
      source: 'video', statDate, cost: '100', grossRevenue: '500', roi: '5', orders: String(40 - i), cpa: '0', ctr: '0', playDepth: '0', raw: {}, syncedAt: now,
    } as never)
    await videoParserDownloadRepo.upsertItem({ id: `ref-${i}`, userId: 'desktop-local', shareUrl: `https://www.tiktok.com/@e2e/video/${creativeId}`, videoId: creativeId, platform: 'tiktok', localVideoPath: reference, status: 'completed', usedStatus: 'unused', createdAt: now, updatedAt: now } as never)
  }
  closeGmvMaxSqlite()
  console.log(`SEED_RESULT ${JSON.stringify({ products, reference })}`)
}

main().catch((error) => { console.error(error); process.exit(1) })
