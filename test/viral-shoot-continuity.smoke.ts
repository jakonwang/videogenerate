/**
 * 成片前后对比冒烟测试：本机现做小视频 + 假看图，不联网、不花钱。
 * 运行：npx tsx test/viral-shoot-continuity.smoke.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const root = mkdtempSync(join(tmpdir(), 'viral-continuity-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const { runFfmpeg } = await import('../src/main/modules/ffmpeg/runner')
  const { NECK_PROMPT, checkContinuity, neckSecs } = await import('../src/main/modules/viral-shoot/continuity')

  /** 每段一个纯色，接成一条 */
  const film = async (name: string, parts: Array<[color: string, sec: number]>) => {
    const out = join(root, `${name}.mp4`)
    await runFfmpeg({ args: ['-y', '-loglevel', 'error', ...parts.flatMap(([color, sec]) => ['-f', 'lavfi', '-i', `color=c=${color}:s=360x640:r=10:d=${sec}`]), '-filter_complex', `${parts.map((_, i) => `[${i}:v]`).join('')}concat=n=${parts.length}:v=1:a=0`, '-pix_fmt', 'yuv420p', out] })
    return out
  }
  /** 假看图：真的去量左右两半的颜色，这样挑错了帧测试就过不了 */
  const sideColor = async (path: string, left: number) => {
    const { channels } = await sharp(await sharp(path).extract({ left, top: 10, width: 700, height: 500 }).toBuffer()).stats()
    return channels.slice(0, 3).map(({ mean }) => mean)
  }
  const fake = (options: { pendants?: (side: number[]) => number; neck?: (side: number[]) => object; place?: string[]; dead?: boolean } = {}) => {
    const asked = { place: 0, neck: 0 }
    const ask = async (_target: unknown, _system: string, parts: any[]) => {
      const neck = parts[0].text === NECK_PROMPT
      asked[neck ? 'neck' : 'place'] += 1
      if (options.dead) throw new Error('平台没回答')
      const [a, b] = await Promise.all([sideColor(parts[1].imagePath, 0), sideColor(parts[1].imagePath, 750)])
      if (neck) {
        const side = (color: number[]) => options.neck?.(color) ?? { in_view: true, count: options.pendants?.(color) ?? 1 }
        return JSON.stringify({ left: side(a!), right: side(b!) })
      }
      const forced = options.place?.shift()
      return JSON.stringify({ left: '', right: '', answer: forced ?? (Math.hypot(...a!.map((value, i) => value - b![i]!)) > 60 ? 'different' : 'same') })
    }
    return { ask, asked }
  }
  const target = {} as any
  const run = (videoPath: string, spans: any[], ai: ReturnType<typeof fake>, extra = {}) => checkContinuity({ videoPath, spans, target, workDir: join(root, 'work'), ask: ai.ask as any, ...extra })

  const steady = await film('steady', [['0x203040', 4]])
  const flips = await film('flips', [['0x101010', 2], ['0xc0b090', 2]])

  // 背景没变：不花钱问背景，只数项链
  let ai = fake()
  assert.deepEqual(await run(steady, [{ id: 's1', from: 0, to: 4 }], ai), { ok: true })
  assert.deepEqual(ai.asked, { place: 0, neck: 3 })

  // 按计划算的片长比成片多一截（A-280）：片尾照样抽得到图，不会每次都没看成；整段都在片尾外的不看
  ai = fake()
  assert.deepEqual(await run(steady, [{ id: 's1', from: 0, to: 4.4 }, { id: 's2', from: 4.4, to: 5 }], ai), { ok: true })
  assert.equal(ai.asked.neck, 3)

  // 只拍手的镜头连项链也不问；卖的就是项链时也不问
  ai = fake()
  assert.deepEqual(await run(steady, [{ id: 's1', from: 0, to: 4, person: false }], ai), { ok: true })
  assert.deepEqual(await run(steady, [{ id: 's1', from: 0, to: 4 }], ai, { kind: 'necklace' }), { ok: true })
  assert.deepEqual(ai.asked, { place: 0, neck: 0 })

  // 一个镜头里背景从黑变米色：抓到，问两遍才算
  ai = fake()
  const changed = await run(flips, [{ id: 's1', from: 0, to: 4 }], ai)
  assert.ok(changed && !changed.ok && changed.kind === 'place' && changed.shotIds.join() === 's1' && changed.atSec >= 2)
  assert.equal(ai.asked.place, 2)

  // 第二遍说没变，不算
  ai = fake({ place: ['different', 'same'] })
  assert.deepEqual(await run(flips, [{ id: 's1', from: 0, to: 4 }], ai), { ok: true })

  // 本来就是两个地方的参考：镜头之间不比；没说会换就要比
  const two = [{ id: 's1', from: 0, to: 2 }, { id: 's2', from: 2, to: 4 }]
  ai = fake()
  assert.deepEqual(await run(flips, two, ai, { placesChange: true }), { ok: true })
  assert.equal(ai.asked.place, 0)
  const cut = await run(flips, two, fake())
  assert.ok(cut && !cut.ok && cut.shotIds.join() === 's2')

  // 项链一颗变两颗
  ai = fake({ place: ['same'], pendants: (color) => (color[0]! > 100 ? 2 : 1) })
  const necklace = await run(flips, two, ai, { placesChange: true })
  assert.ok(necklace && !necklace.ok && necklace.kind === 'worn' && necklace.shotIds.join() === 's2')
  assert.match(necklace.reason, /1 颗变成 2 颗/)

  // 项链从无到有、从有到无：算前后不一，记在戴着的那个镜头头上；没看到脖子的不算没戴
  const none = { neck: true, necklace: 'no', in_view: false, count: 0 }
  const worn = { neck: true, necklace: 'yes', in_view: true, count: 1 }
  const plainChain = { ...worn, count: 0 }
  const hidden = { neck: false, necklace: 'unclear', in_view: false, count: 0 }
  const neckRun = (dark: object, bright: object) => run(flips, two, fake({ neck: (color) => (color[0]! > 100 ? bright : dark) }), { placesChange: true }) as Promise<any>
  const came = await neckRun(none, worn)
  assert.deepEqual([came.ok, came.kind, came.shotIds], [false, 'worn', ['s2']])
  assert.match(came.reason, /后来多出一条/)
  const gone = await neckRun(worn, none)
  assert.deepEqual([gone.ok, gone.shotIds], [false, ['s1']])
  assert.equal((await neckRun(none, plainChain)).ok, false, '光链子也是项链')
  for (const [a, b] of [[none, none], [none, hidden], [hidden, worn], [worn, hidden], [{ ...none, neck: false }, worn], [plainChain, worn]] as const) assert.deepEqual(await neckRun(a, b), { ok: true }, JSON.stringify([a, b]))

  // 平台没回答、视频读不出来：没看成，不能当合格
  assert.equal(await run(steady, [{ id: 's1', from: 0, to: 4 }], fake({ dead: true })), null)
  assert.equal(await run(join(root, 'none.mp4'), two, fake()), null)

  // 取时间点：跳过只拍手的镜头，不越界
  const secs = neckSecs([{ id: 'a', from: 0, to: 2 }, { id: 'b', from: 2, to: 5, person: false }, { id: 'c', from: 5, to: 8 }])
  assert.equal(secs.length, 6)
  assert.ok(secs.every((sec) => (sec > 0 && sec < 2) || (sec > 5 && sec < 8)))
  assert.ok(!existsSync(join(root, 'work', 'continuity')), '临时图要清掉')
  console.log('viral-shoot-continuity smoke 通过')
}

main().finally(() => rmSync(root, { recursive: true, force: true })).catch((error) => { console.error(error); process.exit(1) })
