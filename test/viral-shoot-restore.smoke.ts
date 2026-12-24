/**
 * 成片留底和恢复：重做前自动抄一份，最多三版；换回旧版后要重新审；重做没成但旧片还在的能找回来。
 * 全是本机假的，不联网、不花钱。运行：npx tsx test/viral-shoot-restore.smoke.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-restore-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const { viralShootService: service, setViralShootTestDependencies } = await import('../src/main/modules/viral-shoot/service')
  const { viralJobStore } = await import('../src/main/modules/viral-shoot/jobStore')
  const { neededFiles } = await import('../src/main/modules/viral-shoot/cleanup')
  const { getAppPaths } = await import('../src/main/lib/paths')
  const guarded: string[] = []
  let refuse = ''
  // 看商品图就报错：重做永远不成，也不会真的去花钱
  const engine = new Proxy({}, { get: () => async () => { throw new Error('假的：做不成') } })
  setViralShootTestDependencies({ engine: engine as never, listProducts: async () => [{ id: 'p', name: 'A-1' }] as never, redoGuard: async (ref) => { if (refuse) throw new Error(refuse); guarded.push(ref) } })
  const jobs = join(getAppPaths().dataDir, 'viral-shoot')
  const make = async (id: string, over: object) => {
    const dir = join(jobs, id)
    mkdirSync(dir, { recursive: true })
    const finalPath = join(dir, 'final.mp4')
    writeFileSync(finalPath, `${id} v1`)
    utimesSync(finalPath, 1000, 1000)
    const job = { id, createdAt: 1, updatedAt: 1, status: 'done', step: 'check', referencePath: 'r.mp4', productId: 'p', productName: 'A-1', card: { suitable: true, reason: '', summary: '', person: '', room: '', shots: [], captions: [] }, images: {}, takes: {}, usage: { images: 1, videos: 1 }, finalPath, finalTakes: ['t1.mp4'], ...over } as never
    ;(await viralJobStore.read()).set(id, job)
    await viralJobStore.save(job)
    return finalPath
  }
  const get = async (id: string) => (await service.list()).find((job) => job.id === id)!
  const settle = async (id: string) => { for (let i = 0; i < 200; i += 1) { if (['failed', 'stopped'].includes((await get(id)).status)) return; await new Promise((resolve) => setTimeout(resolve, 20)) } throw new Error('没停下来') }

  // 重做前留底；重做失败，旧片能换回来，原来的毛病也还记着
  const a = await make('a', { status: 'review', problems: ['链子有点短'] })
  await service.retry('a')
  await settle('a')
  const kept = (await get('a')).oldFinals!
  assert.equal(kept.length, 1)
  assert.equal(readFileSync(kept[0]!.path, 'utf8'), 'a v1')
  assert.ok(neededFiles(await get('a'), join(jobs, 'a')).has((process.platform === 'win32' ? kept[0]!.path.toLowerCase() : kept[0]!.path)), '清理时不删留底')
  writeFileSync(a, 'a v2')
  await service.restoreFinal('a', kept[0]!.path)
  const back = await get('a')
  assert.deepEqual([back.status, back.error, back.finalTakes, readFileSync(a, 'utf8')], ['review', undefined, ['t1.mp4'], 'a v1'])
  assert.match(back.problems!.join(), /链子有点短.*恢复回来的旧版/)
  assert.ok(Date.now() - statSync(a).mtimeMs < 60_000, '文件时间是现在：审核认得出换过片子')
  // 被换下来的那版也留着，能再换回去
  assert.equal(back.oldFinals!.length, 1)
  assert.equal(readFileSync(back.oldFinals![0]!.path, 'utf8'), 'a v2')
  assert.equal(guarded.at(-1), 'viral:a')

  // 正在发的不让换，什么都不动
  refuse = '这条正在发布，不能重做'
  await assert.rejects(service.restoreFinal('a', back.oldFinals![0]!.path), /正在发布/)
  assert.equal(readFileSync(a, 'utf8'), 'a v1')
  refuse = ''
  await assert.rejects(service.restoreFinal('a', join(root, 'x.mp4')), /不在了/, '只能换回自己留的')
  await assert.rejects(service.restoreFinal('a'), /不在了/, '好好的片子不用找回')

  // 老任务没有留底、重做没成但片子还在（A-105）
  await make('b', { status: 'failed', error: '没有一条视频合格' })
  await service.restoreFinal('b')
  assert.deepEqual([(await get('b')).status, (await get('b')).error], ['review', undefined])

  // 最多三版，再多删最旧的；恢复最旧的那版时也不会先把它删掉
  const c = await make('c', {})
  for (let i = 2; i <= 5; i += 1) {
    await service.retry('c')
    await settle('c')
    writeFileSync(c, `c v${i}`)
    utimesSync(c, 1000 + i, 1000 + i)
  }
  const olds = (await get('c')).oldFinals!
  assert.deepEqual(olds.map((old) => readFileSync(old.path, 'utf8')), ['c v4', 'c v3', 'c v2'])
  await service.restoreFinal('c', olds[2]!.path)
  assert.equal(readFileSync(c, 'utf8'), 'c v2')
  assert.deepEqual((await get('c')).oldFinals!.map((old) => readFileSync(old.path, 'utf8')), ['c v5', 'c v4', 'c v3'])
  assert.ok(!existsSync(olds[2]!.path))
  console.log('viral-shoot-restore smoke OK')
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) }).finally(() => rmSync(root, { recursive: true, force: true }))
