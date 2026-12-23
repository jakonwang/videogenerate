/**
 * 成片重做以后要重新审：指纹、退回待审、打回后重做的重新进收件箱、旧记录照旧能发。
 * 运行：npx tsx test/review-inbox-redo.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'review-redo-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const { contentIndex } = await import('../src/main/modules/content-hub/contentIndex')
  const { reviewStore } = await import('../src/main/modules/content-hub/stores')
  const { reviewInbox } = await import('../src/main/modules/content-hub/reviewInbox')
  const { clipChanged, clipStamp } = await import('../src/main/modules/content-hub/clipStamp')
  const file = join(root, 'final.mp4')
  writeFileSync(file, 'one')
  const ref = 'viral:a'
  const item: any = { ref, line: 'clone', projectRef: ref, productId: 'p', title: 't', status: 'ready', mediaPath: file, mediaType: 'video', createdAt: Date.now(), updatedAt: Date.now() - 1000 }
  contentIndex.listAll = async () => [structuredClone(item)]
  const record = async () => (await reviewStore.read()).records[ref]!
  const redo = async (content: string, hours = 1) => {
    writeFileSync(file, content)
    const at = new Date(Date.now() + hours * 3_600_000)
    utimesSync(file, at, at)
    item.updatedAt = at.getTime()
  }

  // 日常发也记指纹；文件没动不算换过
  await reviewInbox.sync()
  await reviewInbox.decide({ ref, decision: 'daily', learn: false })
  assert.equal((await record()).stamp, clipStamp(file))
  assert.equal(clipChanged(await record(), file), false)
  item.updatedAt = Date.now() + 10
  await reviewInbox.sync()
  assert.equal((await record()).decision, 'daily', '只是改了别的，不用重审')

  // 不管从哪儿重做的，成片换了就退回待审，Claude 看旧片的意见也清掉
  await reviewStore.mutate((db) => { db.records[ref]!.claude = { ok: true, why: '好', at: 1 } })
  await redo('two!')
  assert.equal(clipChanged(await record(), file), true)
  await reviewInbox.sync()
  assert.deepEqual([(await record()).decision, (await record()).claude, (await record()).stamp], ['pending', undefined, undefined])
  assert.equal((await record()).past!.length, 1)

  // 打回的：没重做不动，重做好了重新进待审；旧的打回还记着，合格率不会变高
  await reviewInbox.decide({ ref, decision: 'redo', reason: 'visual_quality', note: '链子断了', learn: false })
  item.updatedAt += 10_000
  await reviewInbox.sync()
  assert.equal((await record()).decision, 'redo')
  await redo('three', 3)
  await reviewInbox.sync()
  assert.equal((await record()).decision, 'pending')
  assert.deepEqual((await record()).past!.map((old) => old.decision), ['daily', 'redo'])
  const { lessonsForProduct } = await import('../src/main/modules/ai-manager/productionSources')
  assert.match(lessonsForProduct([await record()], () => 'earring', 'earring', 'p', Date.now()).join(), /链子断了/, '打回的原因重做后还记得')

  // 重做中：不列出来，也不能通过
  Object.assign(item, { status: 'running', mediaPath: undefined })
  assert.deepEqual([(await reviewInbox.list()).length, (await reviewInbox.counts()).pending], [0, 0])
  await assert.rejects(reviewInbox.decide({ ref, decision: 'daily' }), /正在重做/)
  Object.assign(item, { status: 'ready', mediaPath: file })
  assert.equal((await reviewInbox.list()).length, 1)

  // 点「再做一次」之前先退回；没审过的、没有记录的不出错
  await reviewInbox.decide({ ref, decision: 'daily', learn: false })
  await reviewInbox.beforeRedo(ref)
  await reviewInbox.beforeRedo('viral:none')
  assert.equal((await record()).decision, 'pending')

  // 以前审的没有指纹：文件比审核早照旧能发，比审核晚的就是换过；别的线不受影响
  const at = statSync(file).mtimeMs
  assert.equal(clipChanged({ ref, decidedAt: at + 1000 }, file), false)
  assert.equal(clipChanged({ ref, decidedAt: at - 1000 }, file), true)
  assert.equal(clipChanged({ ref: 'clone:x', decidedAt: at - 1000 }, file), false)
  assert.equal(clipChanged({ ref, decidedAt: at - 1000 }, join(root, 'none.mp4')), false)
  console.log('review-inbox-redo smoke OK')
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 留给系统清理 */ }
    process.exit()
  })
