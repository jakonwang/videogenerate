/**
 * 爆款脚本库：从任务里收整条拍法、换过镜头的不算、另存一份、圈形款不选手拿、按销量随机抽。
 * 不联网、不花钱。运行：npx tsx test/viral-scripts.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-scripts-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const { luckyOrder, openingCloseness, scriptFits, scriptFlat, scriptLook, scriptOf } = await import('../src/shared/viralScripts')
  const { scriptLibrary, resetScriptLibraryForTest } = await import('../src/main/modules/viral-shoot/scriptLibrary')
  const { viralJobStore } = await import('../src/main/modules/viral-shoot/jobStore')
  const { getAppPaths } = await import('../src/main/lib/paths')
  const dbDir = getAppPaths().dbDir
  assert.ok(dbDir.startsWith(root))

  /* ---------- 一条脚本：先后照原片，开头、总时长、手拿占多少 */
  const shot = (action: string, startSec: number, endSec: number, more: object = {}) => ({ id: 's', action, startSec, endSec, frameSec: startSec, setup: 1, framing: 'f', motion: 'm', faceVisible: false, ...more }) as never
  const make = (...shots: never[]) => scriptOf({ id: 'r', kind: 'earring', card: { shots, light: 'soft', summary: 's' }, at: 1 })!
  const mixed = make(shot('worn', 4, 10), shot('pair', 0, 4))
  assert.deepEqual([mixed.opening, mixed.durationSec, mixed.beats.map((item) => item.action)], ['pair', 10, ['pair', 'worn']])
  assert.deepEqual(scriptLook(mixed), { opening: 'pair', pose: 'worn', inHand: 0.4 })
  assert.equal(scriptOf({ id: '', kind: 'earring', card: { shots: [shot('worn', 0, 3)], light: '', summary: '' }, at: 1 }), null)
  assert.deepEqual(scriptLook(undefined, { pose: 'worn', poses: ['touch', 'worn'] }), { opening: 'touch', pose: 'worn', inHand: 0 }, '没有脚本看体检')
  assert.deepEqual(scriptLook({ ...mixed, partial: true }, { pose: 'tray', poses: ['tray'] })!.opening, 'tray', '只留了一两段的不如体检准')
  assert.equal(scriptLook(), undefined)

  /* ---------- 圈形款：开头手拿、一半以上手拿都不行；只捏着一只可以；别的款不管 */
  const hoop = 'One small hinged hoop, plain polished metal'
  const fits = (script: ReturnType<typeof make>, design = hoop) => scriptFits(scriptLook(script)!, design, 'earring')
  assert.deepEqual([fits(mixed), fits(make(shot('worn', 0, 2), shot('rest', 2, 5))), fits(make(shot('worn', 0, 4), shot('rest', 4, 6))), fits(make(shot('hold', 0, 4)))], [false, false, true, true])
  assert.deepEqual([fits(mixed, 'bow stud'), scriptFits(scriptLook(mixed)!, undefined, 'earring')], [true, true])

  /* ---------- 开头够不够近：和这款要的最低占比比 */
  const { minEarPercent } = await import('../src/shared/viralShoot')
  const near = (action: string, pct?: number, mm = 13) => openingCloseness(scriptLook(make(shot(action, 0, 3, pct ? { closePct: pct } : {})))!, 'earring', mm)
  assert.deepEqual([near('worn', minEarPercent(13)), near('worn', 80), near('touch'), near('tray', 10)], [1, 1, undefined, undefined])
  assert.ok(near('touch', 13)! < 0.4 && near('touch', 24, 30) === 1)
  assert.deepEqual([openingCloseness(undefined, 'earring', 13), openingCloseness(undefined, 'necklace')], [undefined, 1])
  const seenAs = (distance: string) => openingCloseness(scriptLook(undefined, { pose: 'worn', poses: ['worn'], distance } as never), 'earring', 13)
  assert.deepEqual([seenAs('macro'), seenAs('close'), seenAs('medium')! < 1], [1, undefined, true])
  /* ---------- 圈形款去掉手拿的，剩下的都一样 */
  const flat = (design: string, ...shots: never[]) => scriptFlat(scriptLook(make(...shots))!, design, 'earring')
  const a291 = [shot('touch', 0, 3, { closePct: 17 }), shot('turn', 3, 4, { setup: 2, closePct: 18 }), shot('compare', 4, 7, { setup: 3, closePct: 11 })] as never[]
  assert.deepEqual([flat(hoop, ...a291), flat('bow stud', ...a291), flat(hoop, ...a291, shot('tray', 7, 9, { setup: 4 }) as never), flat(hoop, shot('worn', 0, 5) as never), flat(hoop, ...a291.slice(0, 2))], [true, false, false, false, false])

  /* ---------- 随机：卖得多的机会大，每条都有机会 */
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const wins = { a: 0, b: 0, c: 0 }
  for (let n = 0; n < 6000; n += 1) wins[luckyOrder(['a', 'b', 'c'] as const, (item) => ({ a: 6, b: 3, c: 1 })[item], random)[0]!] += 1
  assert.ok(Math.abs(wins.a / 6000 - 0.6) < 0.03 && Math.abs(wins.b / 6000 - 0.3) < 0.03 && Math.abs(wins.c / 6000 - 0.1) < 0.03, JSON.stringify(wins))
  assert.deepEqual(luckyOrder(['x', 'y'], (item) => (item === 'y' ? 2 : 1), () => 0.5), ['y', 'x'], '运气一样时份量大的先')
  assert.deepEqual(luckyOrder([1, 2, 3], () => 0, () => 0).length, 3)

  /* ---------- 收进库：整条的、换过镜头的、图库任务只剩一两段的 */
  const job = (id: string, over: object, shots: never[]) => ({ id, productId: 'p1', productName: 'A-1', kind: 'earring', createdAt: 100, updatedAt: 100, status: 'done', steps: [], images: {}, takes: {}, usage: { images: 0, videos: 0 }, sourceRef: `creative-ad:${id}`, card: { suitable: true, reason: '', summary: `summary ${id}`, person: '', room: '', shots, captions: [] }, ...over }) as never
  const put = async (item: { id: string }) => { (await viralJobStore.read()).set(item.id, item as never); await viralJobStore.save(item as never) }
  const seen = (id: string, actions: string[]) => {
    mkdirSync(join(dbDir, 'viral-vision'), { recursive: true })
    writeFileSync(join(dbDir, 'viral-vision', `card-${id}.json`), JSON.stringify({ until: Date.now() + 1e9, value: { seconds: actions.length * 3, raw: { suitable: true, summary: `summary ${id}`, shots: actions.map((action, n) => ({ action, startSec: n * 3, endSec: n * 3 + 3, frameSec: n * 3 + 1, setup: n + 1, framing: 'f', motion: 'She turns her head slowly.', closePct: n ? 30 : 7 })) } } }))
  }
  seen('7000000000001', ['pair', 'worn', 'turn'])
  await put(job('7000000000001', { imagesOnly: true, kit: { images: [], design: 'old design' } }, [shot('worn', 3, 6)]))
  await put(job('7000000000002', { createdAt: 200, kit: { images: [], design: hoop, mm: 13 } }, [shot('worn', 0, 3), shot('touch', 3, 6)]))
  await put(job('7000000000003', {}, [shot('worn', 0, 3, { calm: true })]))
  await put(job('7000000000004', { imagesOnly: true }, [shot('tray', 0, 3)]))
  await put(job('7000000000005', { stock: { dailyCount: 1 } }, [shot('tray', 0, 3)]))
  let list = await scriptLibrary.list()
  assert.deepEqual(Object.keys(list).sort(), ['7000000000001', '7000000000002', '7000000000004'], '换过镜头又找不到原样的、从图库拍的都不收')
  assert.deepEqual([list['7000000000001']!.beats.length, list['7000000000001']!.opening, list['7000000000001']!.partial], [3, 'pair', undefined], '图库任务只剩一段，整条从看图记录里找回来')
  assert.deepEqual(list['7000000000001']!.beats.map((one) => one.closePct), [7, 30, 30], '不到 10 的也留着')
  assert.deepEqual([list['7000000000004']!.partial, list['7000000000002']!.partial], [true, undefined])
  assert.deepEqual([...(await scriptLibrary.designs())], [['p1', { design: hoop, mm: 13 }]], '款式用最近认的')

  /* ---------- 以后看到整条的，换掉只有一两段的；新任务自动进来 */
  await put(job('again', { sourceRef: 'creative-ad:7000000000004' }, [shot('tray', 0, 3), shot('worn', 3, 6)]))
  list = await scriptLibrary.list()
  assert.deepEqual([list['7000000000004']!.beats.length, list['7000000000004']!.partial], [2, undefined])

  /* ---------- 任务明细清掉、软件重开：脚本和款式还在 */
  for (const id of ['7000000000001', '7000000000002', '7000000000004', 'again']) { const old = (await viralJobStore.read()).get(id)! as any; delete old.kit; old.card.shots = []; await put(old as never) }
  rmSync(join(dbDir, 'viral-vision'), { recursive: true })
  resetScriptLibraryForTest()
  assert.deepEqual(Object.keys(await scriptLibrary.list()).sort(), ['7000000000001', '7000000000002', '7000000000004'])
  assert.equal((await scriptLibrary.designs()).get('p1')?.mm, 13)
  assert.equal(JSON.parse(readFileSync(join(dbDir, 'viral-scripts.json'), 'utf8')).schemaVersion, 1)
  console.log('viral-scripts smoke OK')
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) }).finally(() => rmSync(root, { recursive: true, force: true }))
