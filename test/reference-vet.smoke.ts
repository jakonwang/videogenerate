/** 爆款参考体检：提示词、解析、什么算不能照拍；存结果、断了接着来、没看成的不存。下载、抽帧、看图都是假的，最后用真 ffmpeg 抽一次。 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { REFERENCE_VET_VERSION, VET_POSES, VET_PROBLEMS, parseReferenceVet, referenceVetPrompt, vetBlocks } from '../src/shared/referenceVet'

const reply = (more: any = {}) => ({ sells: 'earring', poses: ['pair', 'worn', 'pair', 'dance'], pose: 'worn', holder: 'none', distance: 'macro', angle: 'side', scene: 'car', sceneNote: '车里', face: 'part', text: 'some', watermark: false, problems: [], reason: '戴着侧面，好照拍', ...more })

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-refvet-test-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    /* ---------- 解析 */
    const vet = parseReferenceVet(`好的：\n${JSON.stringify(reply())}`)!
    assert.deepEqual([vet.version, vet.pose, vet.poses, vet.scene, vet.face], [REFERENCE_VET_VERSION, 'worn', ['pair', 'worn'], 'car', 'part'], '重复的、不认识的摆法去掉')
    assert.deepEqual(parseReferenceVet(reply({ pose: 'tray' }))!.poses, ['pair', 'worn', 'tray']); assert.equal(parseReferenceVet(reply({ pose: '' }))!.pose, 'pair')
    assert.equal(parseReferenceVet(reply({ poses: [], pose: 'x' }))!.pose, undefined)
    for (const broken of ['', '看不清', '[]', reply({ sells: '耳环' }), reply({ face: '' }), reply({ distance: 'near' }), reply({ angle: 'constructor' }), reply({ problems: '无' })]) assert.equal(parseReferenceVet(broken), null, '没答清楚就当没看成，不编')
    assert.deepEqual(parseReferenceVet(reply({ problems: ['talking', 'talking', 'ugly'] }))!.problems, ['talking'])
    assert.equal(parseReferenceVet(reply({ scene: 'moon' }))!.scene, 'other')

    /* ---------- 能不能照拍 */
    assert.equal(vetBlocks(undefined, 'earring'), '', '没体检过的不拦')
    assert.equal(vetBlocks(vet, 'earring'), '', '露脸、有字幕不算毛病')
    assert.match(vetBlocks(vet, 'ring'), /不是这个品类/); assert.match(vetBlocks({ ...vet, sells: 'mixed' }, 'earring'), /一起卖/)
    assert.match(vetBlocks({ ...vet, problems: ['talking', 'not_seen'] }, 'earring'), /讲话.*看不清/)
    assert.equal(vetBlocks({ ...vet, sells: 'other' }, 'other'), '')

    const prompt = referenceVetPrompt({ seconds: 12.34, cells: 12 })
    for (const word of ['12.3 seconds', '12 cells', ...Object.keys(VET_POSES), ...Object.keys(VET_PROBLEMS)]) assert.ok(prompt.includes(word), word)

    /* ---------- 存结果 */
    const { contactSheet, referenceVets, setReferenceVetTestDependencies, vetReferences } = await import('../src/main/modules/ai-manager/referenceVet')
    let asked: string[] = []
    let answers: Record<string, any[]> = {}
    let [running, most] = [0, 0]
    const fake = () => setReferenceVetTestDependencies({
      now: () => 1000,
      download: async (item) => { if (item.creativeId === 'gone') throw new Error('作品不存在'); return item.creativeId },
      sheet: async (video, out) => { await writeFile(out, video); return 8 },
      see: async (_system, _prompt, image) => {
        const id = await readFile(image, 'utf8')
        asked.push(id); running += 1; most = Math.max(most, running)
        await new Promise((resolve) => setTimeout(resolve, 5))
        running -= 1
        const next = answers[id]?.shift() ?? reply()
        if (next instanceof Error) throw next
        return typeof next === 'string' ? next : JSON.stringify(next)
      },
    })
    fake()
    const items = ['a', 'b', 'a', 'gone', 'c', 'd', 'e', 'f', 'g', 'h'].map((creativeId) => ({ creativeId, source: 'ad' as const }))
    answers = { b: ['乱答', reply({ sells: 'ring' })], c: ['乱答', '还是乱答'], d: [new Error('超时'), reply()], e: [new Error('超时'), new Error('又超时')] }
    const first = await vetReferences(items, { limit: 6, parallel: 99 })
    assert.equal(first.done, 3); assert.deepEqual(first.failed.map((item) => [item.creativeId, item.error]).sort(), [['c', '看图模型没答清楚'], ['e', '又超时'], ['gone', '作品不存在']])
    assert.equal(asked.filter((id) => id === 'a').length, 1, '同一条只看一次'); assert.ok(!asked.includes('f'), '到 limit 就停'); assert.ok(most <= 4, '最多同时 4 条')
    fake() // 关掉软件再打开
    assert.deepEqual(Object.entries(await referenceVets()).map(([id, item]) => [id, item.sells, item.at]).sort(), [['a', 'earring', 1000], ['b', 'ring', 1000], ['d', 'earring', 1000]], '没看成的不存')
    asked = []; answers = {}
    assert.equal((await vetReferences(items, { limit: 99 })).done, 5)
    assert.deepEqual([...new Set(asked)].sort(), ['c', 'e', 'f', 'g', 'h'], '看过的不再花钱')
    assert.ok(existsSync(path.join(root, 'db', 'ai-manager-reference-vet.json')))

    // 两处同时要看同一条：共用一次，只付一次；排着队时别处看完了也不再看
    fake(); asked = []; answers = { bad: ['乱答', '乱答'] }
    const both = await Promise.all([1, 2].map(() => vetReferences(['p', 'q', 'bad'].map((creativeId) => ({ creativeId, source: 'radar' as const })), { limit: 9, parallel: 1 })))
    assert.deepEqual([asked.filter((id) => id === 'p').length, asked.filter((id) => id === 'q').length, asked.filter((id) => id === 'bad').length], [1, 1, 2])
    assert.deepEqual(both.map((item) => [item.done, item.failed.length]), [[2, 1], [2, 1]], '两边都拿到结果')
    answers = {}
    assert.equal((await vetReferences([{ creativeId: 'bad', source: 'radar' }], { limit: 1 })).done, 1, '没看成的以后还能再看')

    /* ---------- 真抽一次：画面比声音短，也没有黑格 */
    const { runFfmpeg } = await import('../src/main/modules/ffmpeg/runner')
    const video = path.join(root, 'v.mp4')
    await runFfmpeg({ args: ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=180x320:r=10:d=4', '-f', 'lavfi', '-i', 'sine=d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video] })
    const sheet = path.join(root, 'sheet.jpg')
    assert.ok(Math.abs(await contactSheet(video, sheet) - 6) < 0.3)
    const sharp = (await import('sharp')).default
    const { width = 0, height = 0 } = await sharp(sheet).metadata()
    assert.deepEqual([width, height], [4 * 360 + 18, 3 * 640 + 12])
    for (let i = 0; i < 12; i += 1) {
      const { channels } = await sharp(await sharp(sheet).extract({ left: (i % 4) * 366 + 100, top: Math.floor(i / 4) * 646 + 200, width: 100, height: 100 }).toBuffer()).stats()
      assert.ok(channels[0]!.mean > 200, `第 ${i + 1} 格是黑的`)
    }
    console.log('reference vet smoke passed')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
