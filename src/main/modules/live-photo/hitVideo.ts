import { randomInt } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import {
  buildHitCaptionPrompt, buildHitStillPrompt, HIT_CAPTION_FALLBACK, HIT_FACTS_PROMPT, HIT_SHOT_KEYS, hitCloseCrop, regionInCrop, hitCutPlan, hitDarkPrompt, hitLocatePrompt, parseHitCaptions, parseHitDark, parseHitFacts, parseHitLocation,
  type HitBox, type HitCaption, type HitProductFacts, type HitShotKey, type HitWho,
} from '../../../shared/hitVideo'
import { getAppPaths } from '../../lib/paths'
import { resolveSubtitleRenderFont } from '../../lib/fontResolve'
import { earringTargetMm } from '../clone/earringSizeFix'
import { cloneRepo } from '../clone/repo'
import type { ModelCredentials } from '../clone/types'
import { probeMedia } from '../ffmpeg/probe'
import { runFfmpeg } from '../ffmpeg/runner'
import { callVision, resolveVisionTarget } from '../mix-pool/tagger'
import { appendLivePhotoLogs, buildLivePhotoLog, livePhotoRoot } from './locateCache'
import { generateWithGrs } from './pasteReplace'
import { checkStillsAgainstProduct } from './productCheck'
import { drawHitSizeGuide } from './hitSizeGuide'
import { livePhotoRepo } from './repo'
import { isMaybePaid } from '../clone/paidTask'
import { shrinkInPlace } from './shrinkInPlace'
import { fairSkin } from './skinTone'
import type { LivePhotoItem, LivePhotoProductSnapshot, LivePhotoStillCheck } from './types'
import { listProductRealPhotos } from './videoPrompts'

/** 爆款拍法：画首帧图、和商品比款式量大小、三段做完自动剪成一条（拍法和提示词在 shared/hitVideo.ts） */

const VISION_SYSTEM = 'You inspect jewelry photos. Reply with JSON only.'

const defaultDeps = {
  draw: async (input: { credentials: ModelCredentials; prompt: string; imagePaths: string[]; outputPath: string }): Promise<unknown> =>
    await generateWithGrs({ ...input, aspectRatio: '9:16', uploadKeyPrefix: 'grsai-input/live-photo/hit' }),
  /** 看图模型；没有配置时返回空，按「没比成」处理 */
  ask: async (credentials: ModelCredentials, prompt: string, imagePaths: string[]): Promise<string> => {
    const target = resolveVisionTarget(credentials)
    return target ? await callVision(target, VISION_SYSTEM, [{ text: prompt }, ...imagePaths.map((imagePath) => ({ imagePath }))], 90_000) : ''
  },
  check: checkStillsAgainstProduct,
  targetMm: earringTargetMm,
}
let deps = defaultDeps
/** 测试用：换掉出图和看图 */
export function __setHitVideoDepsForTest(next: Partial<typeof defaultDeps> | null) {
  deps = next ? { ...defaultDeps, ...next } : defaultDeps
}

const groupDir = (groupId: string) => join(livePhotoRoot(`group-${groupId}`), 'hit')

/** 款式以真实照片为准，再加商品图；最多 3 张 */
async function productRefs(item: LivePhotoItem, product: LivePhotoProductSnapshot) {
  const paths = [...(await listProductRealPhotos(item.productId)).slice(0, 2), product.coverImagePath, product.authoritativeProductReferencePath, ...product.imagePaths]
    .map((path) => String(path || '').trim())
    .filter((path) => path && existsSync(path))
  const refs = [...new Set(paths)].slice(0, 3)
  if (!refs.length) throw new Error('这个商品没有能用的商品图，请先在「我的款式」上传一张清楚的商品图')
  return refs
}

type GroupPlan = { facts: HitProductFacts; mm: number }
const planning = new Map<string, Promise<GroupPlan>>()

/** 整组共用：款式说明和真实毫米数，只看一次 */
async function groupPlan(item: LivePhotoItem, credentials: ModelCredentials, refs: string[]): Promise<GroupPlan> {
  const id = item.shotGroup!.id
  const file = join(groupDir(id), 'plan.json')
  try {
    return JSON.parse(await readFile(file, 'utf8')) as GroupPlan
  } catch {
    // 还没看过
  }
  const running = planning.get(id)
  if (running) return await running
  const job = (async () => {
    // 没有款式说明就画，光面星星会画成满钻：接口没回话就多问两次
    let facts: HitProductFacts | null = null
    for (let i = 0; i < 3 && !facts; i += 1) facts = parseHitFacts(await deps.ask(credentials, HIT_FACTS_PROMPT, refs).catch(() => ''))
    // 店里都是小巧款，按款式估的常见毫米数做出来还是显大（2026-12-22 用户看样片说不够紧致）：估的再收一成多，用户自己填的照填
    const guess = async () => {
      const usual = (await deps.targetMm({ credentials, productImagePath: refs[0], category: 'earring', text: facts?.design })) || 12
      // 小坠、普通坠看图分不稳（同一款一次 18 一次 22）：都按 15 封顶；真的长款、大圈才放大
      return Math.max(6, Math.round(usual >= 30 ? usual * 0.85 : Math.min(15, usual * 0.85)))
    }
    const mm = item.hitShot?.sizeMm || (await guess())
    const plan: GroupPlan = { facts: facts ?? { design: '', dark: false, hangs: false }, mm }
    // 没看成的不存，下一段再看
    if (facts) {
      await mkdir(groupDir(id), { recursive: true })
      await writeFile(file, JSON.stringify(plan))
    }
    return plan
  })().finally(() => planning.delete(id))
  planning.set(id, job)
  return await job
}

const clampRegion = (box: HitBox) => ({ x: box.x, y: box.y, width: Math.max(0.01, box.width), height: Math.max(0.01, box.height) })

export async function locate(credentials: ModelCredentials, key: 'touch' | 'box', path: string) {
  const { width = 9, height = 16 } = await sharp(path).metadata()
  // 看图接口常临时没回话：再问一次，别让好图停下来等人
  const once = async () => parseHitLocation(key, await deps.ask(credentials, hitLocatePrompt(key), [path]).catch(() => ''), width / height)
  return (await once()) ?? (await once()) ?? (await once())
}

const middle = (values: number[]) => values.sort((a, b) => a - b)[(values.length - 1) >> 1]

/**
 * 量耳环多少毫米，偏大就由程序原地收小到位。整张图里耳环太小量不准：裁出耳朵（或首饰盒）那一块，同时量三次取中间值。
 * 返回收小后的毫米数；没量成返回 undefined
 */
export async function fitSize(input: { key: 'touch' | 'box'; credentials: ModelCredentials; path: string; mm: number; region: HitBox; ear?: HitBox; workDir: string }) {
  const { width: W = 0, height: H = 0 } = await sharp(input.path).metadata()
  const focus = input.ear ?? input.region
  // 盒子要整个下半部都在里面，才量得出盒宽
  const side = Math.round(Math.min(W, H, Math.max(focus.width * W, focus.height * H) * (input.key === 'box' ? 9 : input.ear ? 1.9 : 6)))
  const left = Math.round(Math.max(0, Math.min(W - side, (focus.x + focus.width / 2) * W - side / 2)))
  const top = Math.round(Math.max(0, Math.min(H - side, (focus.y + focus.height / 2) * H - side / 2)))
  const crop = join(input.workDir, `size-${Date.now()}.png`)
  await sharp(input.path).extract({ left, top, width: side, height: side }).png().toFile(crop)
  const expected = input.key === 'box' ? 2 : 1
  const seen = (await Promise.all([0, 1, 2].map(() => locate(input.credentials, input.key, crop)))).filter((one) => one?.drawnMm && one.earrings.length === expected).map((one) => one!)
  await rm(crop, { force: true })
  if (!seen.length) return undefined
  const drawnMm = middle(seen.map((one) => one.drawnMm!))
  if (drawnMm <= input.mm * 1.06) return drawnMm
  // 最多收到一半：再小说明图本来就画得离谱，重画
  const scale = Math.max(0.5, input.mm / drawnMm)
  const boxes = Array.from({ length: expected }, (_, i) => {
    const pick = (read: (box: HitBox) => number) => middle(seen.map((one) => read(one.earrings[i])))
    const [x0, y0, x1, y1] = [pick((b) => b.x), pick((b) => b.y), pick((b) => b.x + b.width), pick((b) => b.y + b.height)]
    return { x: (left + x0 * side) / W, y: (top + y0 * side) / H, width: ((x1 - x0) * side) / W, height: ((y1 - y0) * side) / H }
  })
  await shrinkInPlace(input.path, boxes, scale)
  console.log('[live-photo] hit earring size', { key: input.key, targetMm: input.mm, before: Math.round(drawnMm), after: Math.round(drawnMm * scale) })
  return drawnMm * scale
}

/** 浅色内衬上数大块的黑（和最大那块比，不到一半的是亮面金属的自然反光、缝隙，真货也有）。看图模型时看见时看不见，程序数得稳 */
export async function countDarkBlobs(path: string, region: HitBox) {
  const { width: W = 0, height: H = 0 } = await sharp(path).metadata()
  const left = Math.min(W - 2, Math.max(0, Math.round(region.x * W)))
  const top = Math.min(H - 2, Math.max(0, Math.round(region.y * H)))
  const width = Math.max(2, Math.min(W - left, Math.round(region.width * W)))
  const height = Math.max(2, Math.min(H - top, Math.round(region.height * H)))
  const { data, info } = await sharp(path).extract({ left, top, width, height }).resize(640, 640, { fit: 'inside' }).greyscale().raw().toBuffer({ resolveWithObject: true })
  const w = info.width
  const seen = new Uint8Array(data.length)
  const areas: number[] = []
  for (let start = 0; start < data.length; start += 1) {
    if (seen[start] || data[start] >= 60) continue
    const stack = [start]
    seen[start] = 1
    let area = 0
    while (stack.length) {
      const at = stack.pop()!
      const x = at % w
      area += 1
      for (const next of [x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1, at - w, at + w]) {
        if (next < 0 || next >= data.length || seen[next] || data[next] >= 60) continue
        seen[next] = 1
        stack.push(next)
      }
    }
    areas.push(area)
  }
  const floor = Math.max(150, Math.max(0, ...areas) * 0.5)
  return areas.filter((area) => area >= floor).length
}

/** 耳环上比商品多出几块实心黑；没看成返回 0（款式那一步还会比） */
async function extraDarkPatches(input: { credentials: ModelCredentials; key: 'touch' | 'box'; path: string; region: HitBox; expected: number; workDir: string }) {
  const { width: W = 0, height: H = 0 } = await sharp(input.path).metadata()
  const { region } = input
  // 商品带黑色时盒子用浅色内衬，直接数
  if (input.key === 'box' && input.expected) return Math.max(0, (await countDarkBlobs(input.path, region)) - input.expected)
  const side = Math.round(Math.min(W, H, Math.max(region.width * W, region.height * H) * (input.key === 'touch' ? 1.7 : 1.25)))
  const left = Math.round(Math.max(0, Math.min(W - side, (region.x + region.width / 2) * W - side / 2)))
  const top = Math.round(Math.max(0, Math.min(H - side, (region.y + region.height / 2) * H - side / 2)))
  const crop = join(input.workDir, `dark-${Date.now()}.jpg`)
  await sharp(input.path).extract({ left, top, width: side, height: side }).resize(768, 768).jpeg({ quality: 92 }).toFile(crop)
  // 问一次会漏（2026-12-22 盒子图两次里认出一次），没有误报过：问两次，取圈得多的
  const answers = await Promise.all([0, 1].map(async () => parseHitDark(await deps.ask(input.credentials, hitDarkPrompt(input.key), [crop]).catch(() => '')) ?? []))
  const boxes = answers[0].length >= answers[1].length ? answers[0] : answers[1]
  // 圈出来的地方要真的有黑像素才算
  const real = await Promise.all(boxes.map(async (box) => {
    const pixels = await sharp(crop)
      .extract({ left: Math.min(766, Math.round(box.x * 768)), top: Math.min(766, Math.round(box.y * 768)), width: Math.max(2, Math.floor(Math.min(box.width, 1 - box.x) * 767)), height: Math.max(2, Math.floor(Math.min(box.height, 1 - box.y) * 767)) })
      .greyscale().raw().toBuffer()
    return pixels.filter((value) => value < 70).length / pixels.length >= 0.15
  }))
  return Math.max(0, real.filter(Boolean).length - input.expected)
}

/** 画一张并检查：款式和商品比、大小按毫米量。没比成的也写明，交给人看 */
async function drawChecked(input: { item: LivePhotoItem; credentials: ModelCredentials; key: 'touch' | 'box'; refs: string[]; plan: GroupPlan; index: number }) {
  const { credentials, key, refs, plan } = input
  const hit = input.item.hitShot!
  const dir = groupDir(input.item.shotGroup!.id)
  await mkdir(dir, { recursive: true })
  const path = join(dir, `${key}-${input.index + 1}-${Date.now()}.png`)
  const guide = join(dir, `size-guide-${key}.jpg`)
  await drawHitSizeGuide({ key, mm: plan.mm, hangs: plan.facts.hangs, outputPath: guide })
  const draw = () => deps.draw({ credentials, prompt: buildHitStillPrompt({ key, who: hit.who, look: hit.look, mm: plan.mm, facts: plan.facts }), imagePaths: [...refs, guide], outputPath: path })
  // 出图平台偶尔自己报「generate failed」，或把普通的耳朵图误判成违规：再试一次；第二次还不行才算失败
  await draw().catch(async (error) => {
    // 可能已经扣过点了：不自动再买一张
    if (isMaybePaid(error)) throw error
    if (!/generate failed|违规|timeout|超时|fetch failed|ECONN|50\d/i.test(String(error?.message || error))) throw error
    await draw()
  })
  // 皮肤校成白里透粉；校不成就用原图，不影响后面
  await fairSkin(path, hit.who).catch((error) => console.warn('[live-photo] hit skin tone skipped', String((error as Error)?.message || error).slice(0, 200)))
  const found = await locate(credentials, key, path)
  let sizeIssue = ''
  if (!found) sizeIssue = '没认出耳环在哪，款式和大小没比成，请你看一眼'
  else if (key === 'box' && found.count !== 2) sizeIssue = `盒子里认出 ${found.count} 只耳环，应该是一对`
  else {
    const drawnMm = await fitSize({ key, credentials, path, mm: plan.mm, region: found.region, ear: found.ear, workDir: dir })
    if (!drawnMm) sizeIssue = '大小没量成，看一眼耳环是不是偏大'
    else if (drawnMm > plan.mm * 1.1) sizeIssue = `耳环偏大：看着约 ${Math.round(drawnMm)} 毫米，应该约 ${plan.mm} 毫米`
  }
  const region = found ? clampRegion(found.region) : undefined
  const compare = async () => region ? (await deps.check({ credentials, productPaths: refs, stillPaths: [path], region, workDir: join(dir, 'check') }).catch(() => []))[0] : undefined
  const design = (await compare()) ?? (await compare())
  const darkIssue = region && plan.facts.darkCount !== undefined &&
    (await extraDarkPatches({ credentials, key, path, region, expected: plan.facts.darkCount * (key === 'box' ? 2 : 1), workDir: dir })) > 0 ? '耳环上多了一块黑色，商品没有' : ''
  const reasons = [design && !design.same ? design.reason : '', darkIssue, design || !region ? '' : '款式没比成，请对照商品图看一眼', sizeIssue].filter(Boolean)
  const check: LivePhotoStillCheck = { same: !reasons.length, reason: reasons.join('；') || '一致' }
  // 看图接口没回话、没比成：重画也没用，直接交给人看
  return { path, check, region, unsure: !found || !design }
}

export type HitStillResult = { item: LivePhotoItem; stillPath: string }

/** 一次出图最多自动画几张：第一张没通过再补一张，还不行就停下来等人挑 */
const AUTO_DRAWS = 2

/**
 * 拿到这一段的首帧图。会抛两种「停下来」：
 * [awaiting_still_pick] 图没通过检查，等人挑；[waiting_shot] 「戴上」要等同组的耳朵图定下来。
 */
export async function prepareHitStill(input: { item: LivePhotoItem; product: LivePhotoProductSnapshot; credentials: ModelCredentials }): Promise<HitStillResult> {
  let item = input.item
  const key = item.shotGroup!.key as HitShotKey
  const outDir = join(livePhotoRoot(item.id), 'generated-still')
  await mkdir(outDir, { recursive: true })
  if (key === 'puton') {
    const ear = await hitSibling(item, 'touch')
    if (!ear) throw new Error('同组的「碰耳朵」那条已经删掉了，这条没有图可用，请重新做一组')
    const source = String(ear.generatedStillPath || '')
    if (!source || !existsSync(source)) throw new Error('[waiting_shot] 等同组的耳朵图')
    const { width = 0, height = 0 } = await sharp(source).metadata()
    const stillPath = join(outDir, `hit-puton-${Date.now()}.png`)
    const crop = hitCloseCrop(width, height, ear.hitShot?.region)
    await sharp(source).extract(crop).resize(1080, 1920, { fit: 'cover' }).png().toFile(stillPath)
    // 款式说明、毫米数跟耳朵那条走，视频提示词要用
    return { item: { ...item, hitShot: { ...item.hitShot!, facts: ear.hitShot?.facts, sizeMm: ear.hitShot?.sizeMm, region: ear.hitShot?.region && regionInCrop(ear.hitShot.region, width, height, crop), videoRedone: undefined } }, stillPath }
  }
  const picked = typeof item.pickedStillIndex === 'number' ? item.stillCandidates?.[item.pickedStillIndex] : undefined
  let candidates = (item.stillCandidates || []).filter((candidate) => candidate.path && existsSync(candidate.path))
  let chosen = picked && existsSync(picked.path) ? picked : item.moreStills ? undefined : candidates.find((candidate) => candidate.check?.same)
  if (!chosen) {
    const askedByUser = Boolean(item.moreStills)
    const refs = await productRefs(item, input.product)
    const plan = await groupPlan(item, input.credentials, refs)
    const draws = askedByUser ? 1 : Math.max(0, AUTO_DRAWS - candidates.length)
    for (let i = 0; i < draws && !chosen; i += 1) {
      const drawn = await drawChecked({ item, credentials: input.credentials, key, refs, plan, index: candidates.length })
      const latest = (await livePhotoRepo.get(item.id)) || item
      candidates = [...candidates, { path: drawn.path, check: drawn.check, region: drawn.region }]
      item = await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(latest, [buildLivePhotoLog(`[live-photo] 爆款拍法：画好第 ${candidates.length} 张（${drawn.check.reason}）`, drawn.check.same ? 'success' : 'info')]),
        stillCandidates: candidates,
        moreStills: undefined,
        hitShot: { ...latest.hitShot!, facts: plan.facts, sizeMm: plan.mm },
        updatedAt: Date.now(),
      })
      // 用户自己要求补的，补完让用户挑
      if (drawn.check.same && !askedByUser) chosen = drawn
      if (drawn.unsure) break
    }
  }
  if (!chosen) throw new Error('[awaiting_still_pick] 图没通过检查，等你挑')
  const stillPath = join(outDir, `hit-${key}-${Date.now()}.png`)
  let region = chosen.region
  if (key === 'touch' && region) {
    const { width = 0, height = 0 } = await sharp(chosen.path).metadata()
    const crop = hitCloseCrop(width, height, region)
    await sharp(chosen.path).extract(crop).resize(1080, 1920, { fit: 'cover' }).png().toFile(stillPath)
    region = regionInCrop(region, width, height, crop)
  } else await copyFile(chosen.path, stillPath)
  item = { ...item, hitShot: { ...item.hitShot!, region, videoRedone: undefined } }
  return { item, stillPath }
}

async function hitGroup(groupId: string) {
  return (await livePhotoRepo.list()).filter((entry) => entry.replaceMode === 'hit' && entry.shotGroup?.id === groupId)
}
export async function hitSibling(item: LivePhotoItem, key: HitShotKey) {
  return (await hitGroup(String(item.shotGroup?.id || ''))).find((entry) => entry.shotGroup?.key === key)
}

/** 新任务用谁出镜：随机起头，同一批轮着换 */
export const nextHitLook = () => randomInt(0, 1000)

const quoteFilter = (path: string) => `'${path.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\\\\\''")}'`

async function captionsFor(item: LivePhotoItem): Promise<[string, string] | null> {
  const hit = item.hitShot!
  if (hit.captions) return hit.captions
  const language = (hit.caption || 'none') as HitCaption
  if (language === 'none') return null
  const credentials = await cloneRepo.getCredentials()
  const prompt = buildHitCaptionPrompt({ language, design: hit.facts?.design || '', who: hit.who as HitWho, angle: hit.look })
  for (let i = 0; i < 2; i += 1) {
    const lines = parseHitCaptions(await deps.ask(credentials, prompt, []).catch(() => ''))
    if (lines) return lines
  }
  return HIT_CAPTION_FALLBACK[language]
}

const cutting = new Set<string>()

/** 三段都做完、都没标「不像原款」：剪成一条，放进混剪成片库。同一组素材只剪一次，重做了哪段就再剪一条 */
export async function cutHitVideo(groupId: string): Promise<string | null> {
  if (!groupId || cutting.has(groupId)) return null
  cutting.add(groupId)
  try {
    const group = await hitGroup(groupId)
    const shots = new Map(group.map((entry) => [entry.shotGroup!.key as HitShotKey, entry]))
    const ready = HIT_SHOT_KEYS.every((key) => {
      const entry = shots.get(key)
      return entry && entry.packagingStatus === 'completed' && !entry.mixExcluded && entry.motionVideoPath && existsSync(entry.motionVideoPath)
    })
    if (!ready) return null
    const lead = shots.get('touch')!
    const signature = HIT_SHOT_KEYS.map((key) => shots.get(key)!.motionVideoPath + ':' + (shots.get(key)!.autoFlowStatus?.lastCompletedAt || 0)).join('|')
    if (lead.hitCut?.signature === signature) return lead.hitCut.path
    const goodUntil = (key: HitShotKey) => {
      const { mixCheck, mixExcluded } = shots.get(key)!
      return mixExcluded === undefined ? mixCheck?.goodUntilSec : undefined
    }
    const plan = hitCutPlan(Object.fromEntries(HIT_SHOT_KEYS.map((key) => [key, goodUntil(key)])))
    if (!plan) return null

    const captions = await captionsFor(lead)
    const work = groupDir(groupId)
    const outDir = join(getAppPaths().dataDir, 'exports', 'live-photo', 'hit')
    await Promise.all([mkdir(work, { recursive: true }), mkdir(outDir, { recursive: true })])
    const font = resolveSubtitleRenderFont('tiktok sans').path
    const inputs = await Promise.all(plan.map(async (part) => {
      const path = shots.get(part.key)!.motionVideoPath!
      return { part, path, media: await probeMedia(path) }
    }))
    const filters: string[] = []
    const box = shots.get('box')!.hitShot?.region
    inputs.forEach(({ part, media }, i) => {
      // 盒子特写：以耳环为中心裁到 65%
      const cx = box ? box.x + box.width / 2 : 0.47
      const cy = box ? box.y + box.height / 2 : 0.6
      const crop = part.close ? `crop=trunc(iw*0.65/2)*2:trunc(ih*0.65/2)*2:'max(0,min(iw-ow,iw*${cx.toFixed(3)}-ow/2))':'max(0,min(ih-oh,ih*${cy.toFixed(3)}-oh/2))',` : ''
      filters.push(`[${i}:v]${crop}scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,setsar=1,fps=24,format=yuv420p,setpts=PTS-STARTPTS[v${i}]`)
      const sound = 'aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo'
      filters.push(media.hasAudio
        ? `[${i}:a]${sound},apad,atrim=0:${part.length},asetpts=PTS-STARTPTS,afade=t=in:d=0.05[a${i}]`
        : `anullsrc=r=44100:cl=stereo,${sound},atrim=0:${part.length}[a${i}]`)
    })
    let texts = ''
    if (captions && font) {
      const first = plan[0].length
      const third = first + plan[1].length
      const spans = [[0, first], [third, third + plan[2].length]]
      texts = (await Promise.all(captions.map(async (line, i) => {
        const file = join(work, `caption-${i + 1}.txt`)
        await writeFile(file, line, 'utf8')
        return `,drawtext=textfile=${quoteFilter(file)}:expansion=none:fontfile=${quoteFilter(font)}:fontsize=${[...line].length > 30 ? 56 : 64}:fontcolor=white:borderw=6:bordercolor=black:x=(w-tw)/2:y=330:enable='gte(t,${spans[i][0]})*lt(t,${spans[i][1]})'`
      }))).join('')
    }
    filters.push(`${inputs.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${inputs.length}:v=1:a=1[vc][ac]`, `[vc]null${texts}[vo]`)
    const stamp = Date.now()
    const outPath = join(outDir, `hit-${groupId.slice(0, 8)}-${stamp}.mp4`)
    const draft = join(work, `cut-${stamp}.mp4`)
    await runFfmpeg({
      args: [
        '-y', ...inputs.flatMap(({ part, path }) => ['-ss', String(part.start), '-t', String(part.length), '-i', path]),
        '-filter_complex', filters.join(';'), '-map', '[vo]', '-map', '[ac]', '-r', '24',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-threads', '4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', draft,
      ],
    })
    await copyFile(draft, outPath)
    const durationSec = plan.reduce((sum, part) => sum + part.length, 0)
    const { mixLedger } = await import('../mix-studio/insights')
    await mixLedger.recordRender({
      id: `hit-${groupId}-${stamp}`, createdAt: stamp, productId: String(lead.productId || ''), templateId: '', outDir, outPath,
      plan: { totalDurationSec: durationSec } as any, hash: '', status: 'done', progress: 100, logs: [],
      mix: { mode: 'auto', formulaId: 'builtin:hit_shots', formulaName: '爆款拍法', hookClipId: '', clipIds: [], title: captions?.[0] || '', voiceover: '', language: lead.hitShot?.caption === 'none' ? '' : lead.hitShot?.caption || '' },
    })
    const latest = (await livePhotoRepo.get(lead.id)) || lead
    await livePhotoRepo.upsert({
      ...appendLivePhotoLogs(latest, [buildLivePhotoLog(`[live-photo] 爆款拍法：三段剪成一条，已放进混剪成片库：${outPath}`, 'success')]),
      hitShot: { ...latest.hitShot!, ...(captions ? { captions } : {}) },
      hitCut: { path: outPath, signature, createdAt: stamp },
    })
    return outPath
  } finally {
    cutting.delete(groupId)
  }
}

/** 某段做完、检查完、恢复「不像原款」后调用：凑齐了就剪。剪不成只记日志，三段视频照样能用 */
export function queueHitCut(item: Pick<LivePhotoItem, 'replaceMode' | 'shotGroup'> | null | undefined) {
  if (item?.replaceMode !== 'hit' || !item.shotGroup) return
  const groupId = item.shotGroup.id
  void cutQueue(() => cutHitVideo(groupId)).catch((error) => console.warn('[live-photo] hit cut failed', String((error as Error)?.message || error).slice(0, 400)))
}
/** 1080x1920 同时剪几条会把内存占满：一条一条来 */
let tail: Promise<unknown> = Promise.resolve()
function cutQueue<T>(job: () => Promise<T>): Promise<T> {
  const next = tail.then(job, job)
  tail = next.catch(() => undefined)
  return next
}
export const waitHitCutsForTest = () => tail
