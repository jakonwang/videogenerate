/** 先拉近再换商品：坐标换算、商品够大、清理失败改走只擦一件；比款式、逐段比对的答案解析；后半段变款只用前面。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const dir = mkdtempSync(join(tmpdir(), 'working-scene-'))
process.env.VIDEOGENERATE_DATA_DIR = dir

async function main() {
  const { createWorkingScene, toWorkingBox, WORKING_PRODUCT_PX } = await import('../src/main/modules/live-photo/workingScene')
  const { parseStillChecks } = await import('../src/main/modules/live-photo/productCheck')
  const { parseVerdict, shouldAutoExclude, confirmVerdict } = await import('../src/main/modules/mix-pool/matchCheck')
  const { planDraftShots, createBatchUsage } = await import('../src/shared/mixPlanner')
  const { BUILTIN_FORMULAS } = await import('../src/shared/mixFormula')

  const scene = join(dir, 'scene.png')
  const item = await sharp({ create: { width: 56, height: 80, channels: 3, background: '#ff0000' } }).png().toBuffer()
  await sharp({ create: { width: 940, height: 1672, channels: 3, background: '#c8a08c' } }).composite([{ input: item, left: 480, top: 650 }]).png().toFile(scene)
  const region = { x: 480 / 940, y: 650 / 1672, width: 56 / 940, height: 80 / 1672, source: 'auto', revision: 3, updatedAt: 1 } as any
  const near = (await createWorkingScene({ scenePath: scene, region, outputDir: dir }))!
  assert.ok(near.zoom > 2 && near.zoom <= 3)
  assert.ok(near.productPx >= WORKING_PRODUCT_PX - 1, `商品够大：${near.productPx}`)
  assert.equal(near.regionRevision, 3)
  // 换算后的框正好框住放大后的红块
  const meta = await sharp(near.path).metadata()
  assert.ok(Math.abs(meta.width! / meta.height! - 9 / 16) < 0.01)
  const box = toWorkingBox(region, near.crop)
  const at = async (x: number, y: number) => [...(await sharp(near.path).extract({ left: Math.round(x * meta.width!), top: Math.round(y * meta.height!), width: 1, height: 1 }).removeAlpha().raw().toBuffer())]
  assert.ok((await at(box.x + box.width / 2, box.y + box.height / 2))[1]! < 40)
  assert.ok((await at(box.x + 0.01, box.y + 0.01))[1]! < 90)
  assert.ok((await at(box.x - 0.02, box.y + box.height / 2))[1]! > 120)
  // 商品本来就大：不裁
  assert.equal(await createWorkingScene({ scenePath: scene, region: { ...region, x: 0.2, y: 0.3, width: 0.6, height: 0.3 }, outputDir: dir }), null)

  const checks = parseStillChecks('{"items":[{"n":1,"same":false,"confidence":0.9,"reason":"多了一排钻"},{"n":2,"same":false,"confidence":0.4,"reason":"看不清"},{"n":9,"same":false,"confidence":1}]}', 3)
  assert.deepEqual(checks.map((c) => c?.same), [false, true, undefined])
  assert.deepEqual(parseStillChecks('oops', 2), [undefined, undefined])

  // 第 5 帧开始不对 → 留到第 4 帧，不整条停用；一开始就不对 → 停用
  const secs = [0.1, 1.1, 2.1, 3.1, 4.1, 5.1]
  const late = parseVerdict('{"same":false,"confidence":0.9,"first_bad_frame":5,"reason":"变了"}', secs)!
  assert.equal(late.goodUntilSec, 3.1)
  assert.equal(shouldAutoExclude(late), false)
  assert.equal(shouldAutoExclude(parseVerdict('{"same":false,"confidence":0.9,"first_bad_frame":1}', secs)), true)
  assert.equal(shouldAutoExclude(parseVerdict('{"same":false,"confidence":0.9}', secs)), true)

  // 第二次说一致 → 按一致；两次都说变了 → 取较早的那一秒
  assert.equal(confirmVerdict(late, { same: true, confidence: 0.9, reason: '一致' })!.same, true)
  assert.equal(confirmVerdict(late, { ...late, goodUntilSec: 2.1 })!.goodUntilSec, 2.1)
  assert.equal(confirmVerdict(late, null), null)

  const mk = (id: string) => ({ id, sourceId: `s-${id}`, filePath: id, startSec: 0, endSec: 6, durationSec: 6, origin: 'ai', thumbnailPath: '', framePaths: [], tags: { role: 'wear', secondaryRoles: [], quality: 90, hookScore: 50, issues: [] } }) as any
  const sources = new Map(['a', 'b'].map((id) => [`s-${id}`, { id: `s-${id}`, kind: 'live_photo', durationSec: 6, sceneGroup: 'g', ...(id === 'b' ? { goodUntilSec: 2.8 } : {}) } as any]))
  for (let i = 0; i < 30; i++) {
    const plan = planDraftShots({ pool: { clips: [mk('a'), mk('b')], sourceById: sources }, formula: BUILTIN_FORMULAS.find((f) => f.sameScene)!, usage: createBatchUsage(), allowAi: true })!
    for (const s of plan.shots) if (s.clipId === 'b') assert.ok(s.startSec + s.durationSec <= 2.81)
  }
  // 只有变款的那条：前面不够 4 秒，不出一镜到底
  assert.equal(planDraftShots({ pool: { clips: [mk('b')], sourceById: sources }, formula: BUILTIN_FORMULAS.find((f) => f.sameScene)!, usage: createBatchUsage(), allowAi: true }), null)
  console.log('live photo working scene smoke ok')
}
main().then(() => rmSync(dir, { recursive: true, force: true }), (e) => { console.error(e); process.exit(1) })
