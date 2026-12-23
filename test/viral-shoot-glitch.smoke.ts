/**
 * 一闪而过的坏帧：找得到、剪得掉，正常平移、钻石闪光、手扫过去都不误判。本机现画小视频，不联网、不花钱。
 * 运行：npx tsx test/viral-shoot-glitch.smoke.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { pickViralTake } from '../src/shared/viralShoot'

const root = mkdtempSync(join(tmpdir(), 'viral-glitch-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

const FPS = 24
/** 一根链子加一颗蓝坠子；broken 链子中段碎掉发白，pale 整条链子变淡，flash 坠子闪一下，hand 手指在哪（比胸口的皮肤暗一点，和真片子一样） */
const picture = (options: { dx?: number; broken?: boolean; pale?: boolean; flash?: boolean; hand?: number } = {}) => {
  const dx = options.dx ?? 0
  const links = Array.from({ length: 44 }, (_, i) => {
    const [x, y] = [150 + i * 5 + dx, 200 + i * 9]
    const bad = options.broken && i > 14 && i < 40
    if (bad && i % 3) return ''
    return `<ellipse cx="${x}" cy="${y}" rx="7" ry="4" transform="rotate(60 ${x} ${y})" fill="none" stroke="${bad ? '#f0dcd2' : options.pale ? '#cfa79a' : '#6a6462'}" stroke-width="3"/>`
  }).join('')
  const gem = `<circle cx="${370 + dx}" cy="640" r="38" fill="#3aa0d0" stroke="#555" stroke-width="4"/><path d="M${345 + dx} 640h50M${370 + dx} 615v50" stroke="#17506e" stroke-width="4"/>`
  const flash = options.flash ? `<circle cx="${372 + dx}" cy="636" r="52" fill="#fff"/>` : ''
  const hand = options.hand === undefined ? '' : `<rect x="${options.hand}" y="380" width="600" height="110" rx="55" fill="#d29a8b" stroke="#b07a6e" stroke-width="5"/><rect x="${options.hand + 8}" y="392" width="150" height="86" rx="43" fill="#d5838c"/>`
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280"><rect width="720" height="1280" fill="#dfb3a4"/><rect y="980" width="720" height="300" fill="#f3efe6"/>${links}${gem}${flash}${hand}</svg>`)
}

async function main() {
  const { runFfmpeg } = await import('../src/main/modules/ffmpeg/runner')
  const { probeMedia } = await import('../src/main/modules/ffmpeg/probe')
  const { findGlitches, glitchLimit, withoutGlitches } = await import('../src/main/modules/viral-shoot/glitchFrames')
  const { viralEngine } = await import('../src/main/modules/viral-shoot/engine')

  const film = async (name: string, frame: (i: number) => Parameters<typeof picture>[0], count = 48) => {
    await Promise.all(Array.from({ length: count }, (_, i) => sharp(picture(frame(i))).png({ compressionLevel: 1 }).toFile(join(root, `${name}_${String(i).padStart(3, '0')}.png`))))
    const out = join(root, `${name}.mp4`)
    await runFfmpeg({ args: ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(root, `${name}_%03d.png`), '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', out] })
    return out
  }
  const isBad = (i: number) => i >= 20 && i < 23
  const [bad, pan, flash, hand, shaky, pale] = await Promise.all([
    film('bad', (i) => ({ dx: i * 0.3, broken: isBad(i) })),
    film('pan', (i) => ({ dx: i * 4 })),
    film('flash', (i) => ({ flash: i === 15 || i === 30 || i === 31 })),
    film('hand', (i) => ({ hand: 410 + 350 * Math.cos((i * Math.PI) / 12) })),
    film('shaky', (i) => ({ broken: i > 3 && i % 8 === 0 })),
    // 链子在晃、手就在旁边扫，中间两帧链子变淡
    film('pale', (i) => ({ dx: 12 * Math.sin(i / 4), pale: i === 26 || i === 27, hand: 500 + 60 * Math.sin(i / 3) })),
  ])

  // 3 帧坏帧：时刻准到帧，中间文件不留
  const found = await findGlitches(bad)
  assert.equal(found.length, 1, JSON.stringify(found))
  assert.deepEqual([found[0]!.start, found[0]!.run], [20, 3])
  assert.equal(glitchLimit(found, 2), undefined, '剪得干净，不用重出')
  assert.equal(existsSync(`${bad}.glitch.raw`), false)
  // 只看前面用得到的那一段
  assert.deepEqual(await findGlitches(bad, 0.6), [])

  // 正常的平移、闪光、手扫过去：一处都不能报
  assert.deepEqual(await findGlitches(pan), [])
  assert.deepEqual(await findGlitches(flash), [])
  assert.deepEqual(await findGlitches(hand), [])
  for (const clip of [pan, flash, hand]) assert.deepEqual(await findGlitches(clip, undefined, true), [], '戴着项链的镜头多查一遍，也不能误报')

  // 戴着的项链：手在旁边动、链子在晃，照样看得出发白；别的镜头不查这一项
  assert.deepEqual((await findGlitches(pale, undefined, true)).map(({ start, run }) => [start, run]), [[26, 2]])
  // 两种查法指到同一处只算一次
  assert.deepEqual((await findGlitches(bad, undefined, true)).map(({ start, run }) => [start, run]), [[20, 3]])
  // 都合格时先用坏帧少的
  const take = (path: string, confidence: number, count: number) => ({ modelId: 'm', status: 'ok' as const, path, confidence, cuts: Array.from({ length: count }, () => ({ from: 1, to: 1.1 })) })
  assert.equal(pickViralTake([take('a', 0.98, 5), take('b', 0.95, 1)])!.path, 'b')
  assert.equal(pickViralTake([take('a', 0.98, 1), take('b', 0.95, 0)])!.path, 'a')

  // 坏得太多，或者剪掉后接不上：判不合格
  const many = await findGlitches(shaky)
  assert.ok(many.length > 4, JSON.stringify(many))
  assert.ok(glitchLimit(many, 2)! > 1)
  assert.equal(glitchLimit([{ from: 1, to: 1.1, jump: 0.3 }], 9), 1)

  // 剪开：挨着头尾的、倒放的
  const clip = { path: 'a', from: 0.3, to: 3, reverse: false }
  assert.deepEqual(withoutGlitches(clip), [clip])
  assert.deepEqual(withoutGlitches(clip, [{ from: 2, to: 2.1 }, { from: 1, to: 1.1 }, { from: 5, to: 5.1 }, { from: 0.1, to: 0.2 }]).map(({ from, to }) => [from, to]), [[0.3, 1], [1.1, 2], [2.1, 3]])
  assert.deepEqual(withoutGlitches(clip, [{ from: 0.2, to: 0.4 }, { from: 2.9, to: 3.1 }]).map(({ from, to }) => [from, to]), [[0.4, 2.9]])
  assert.deepEqual(withoutGlitches({ ...clip, reverse: true }, [{ from: 1, to: 1.1 }]).map(({ from, to }) => [from, to]), [[1.1, 3], [0.3, 1]])

  // 真的拼一条：坏帧没了，时长只短了那几帧；倒着放也一样
  for (const reverse of [false, true]) {
    const outPath = join(root, `final_${reverse}.mp4`)
    await viralEngine.compose({ clips: withoutGlitches({ path: bad, from: 0, to: 2, reverse }, found), captions: ['Xinh', 'Yêu'], captionY: 0.84, outPath })
    assert.deepEqual(await findGlitches(outPath), [])
    const { durationSec } = await probeMedia(outPath)
    assert.ok(Math.abs(durationSec - (2 - 3 / FPS)) < 0.08, String(durationSec))
    // 换字幕那一下不能有一帧没字幕：字幕是白的，逐帧量那一条最亮的地方
    await runFfmpeg({ args: ['-y', '-loglevel', 'error', '-i', outPath, '-vf', 'crop=600:160:240:1530', join(root, `cap_${reverse}_%03d.png`)] })
    for (let i = 1; existsSync(join(root, `cap_${reverse}_${String(i).padStart(3, '0')}.png`)); i += 1) {
      const { channels } = await sharp(join(root, `cap_${reverse}_${String(i).padStart(3, '0')}.png`)).greyscale().stats()
      assert.ok(channels[0]!.min < 60, `第 ${i} 帧没字幕`)
    }
  }
}

main().then(() => console.log('viral-shoot-glitch smoke ok')).finally(() => rmSync(root, { recursive: true, force: true })).catch((error) => {
  console.error(error)
  process.exit(1)
})
