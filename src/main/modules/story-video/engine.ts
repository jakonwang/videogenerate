import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import sharp from 'sharp'
import type { StoryLine, StoryShot } from '../../../shared/storyVideo'
import { storyTakeSeconds } from '../../../shared/storyVideo'
import { findVideoModelSpec, type VideoModelSpec } from '../../../shared/videoModels'
import { cautiousSizeMm, realSizeMm } from '../../../shared/productSize'
import { productCategoryLabel } from '../../../shared/productCategories'
import { viralKindSpec } from '../../../shared/viralKindSpec'
import { shootKindOf } from '../../../shared/viralKinds'
import { viralSizeText } from '../../../shared/viralShoot'
import { isRefusal, neverConnected } from '../clone/paidTask'
import { toPublicUrlViaQiniu } from '../clone/qiniu'
import { generateWithXibapi, hasXibapi, isXibapiResting } from '../clone/xibapiImage'
import { probeMedia } from '../ffmpeg/probe'
import { withClearImage } from '../product-codes/clearImages'
import { photosTooSmall, productPhotos } from '../products/photoQuality'
import { productsRepo } from '../products/repo'
import { statedSize, withinStated } from '../products/statedSize'
import { maybeSubmitted, MODEL_ORDER } from '../viral-shoot/engine'
import { checkFinal, checkImage, checkTake } from './checks'
import { compose } from './compose'
import { askJson, deps, plainError, redact, viewsOf, withTemp } from './deps'
import { foreignLine, lineSeconds, normalizeIdeas, normalizeScript, type Script } from './plan'
import { castPrompt, firstPrompt, reviewPrompt, rewritePrompt, shotPrompt, thinkPrompt, translatePrompt, videoPrompt, WRITER, writePrompt, CHECKER } from './prompts'
import type { StoryBrief, StoryEngine, StoryProduct } from './types'

/** 剧情创意真正调平台、调 ffmpeg 的部分。先后顺序和重试在 service.ts */

const clean = async <T>(fallback: string, run: () => Promise<T>): Promise<T> => {
  try {
    return await run()
  } catch (error) {
    console.warn('[story-video]', fallback, redact(error))
    throw plainError(error, fallback)
  }
}

async function product(productId: string): Promise<StoryProduct> {
  const found = (await productsRepo.list()).find((one) => one.id === productId)
  if (!found) throw new Error('商品库里没有这个商品了')
  const ready = await withClearImage(found)
  const photos: string[] = []
  // 坏图、打不开的不要
  for (const path of await productPhotos(ready)) if (photos.length < 3 && (await sharp(path).metadata().then(() => true, () => false))) photos.push(path)
  if (!photos.length) throw new Error('这个商品没有图片，请先到商品库加一张清楚的正面大图')
  if (await photosTooSmall(ready)) throw new Error('商品图太小，看不清款式。请到商品库换一张清楚的正面大图')
  const kind = shootKindOf(ready)
  const stated = await statedSize(kind, ready).catch(() => undefined)
  const about = [ready.productAnalysis?.sizeScale, ready.productAnalysis?.summary].map((value) => String(value ?? '')).join('; ')
  const text = kind === 'earring' ? about : viralSizeText(about)
  // 资料没写就按款式的常见大小估：不说多大，画出来会大一倍。认不出品类的不猜
  const guess = kind === 'other' || kind === 'phone_strap' ? undefined : cautiousSizeMm(kind, realSizeMm({ kind, text }), false, text)
  const sizeMm = stated?.mm ?? withinStated(guess, stated)
  return { id: ready.id, name: ready.name, photos, kindLabel: kind === 'other' ? productCategoryLabel(ready.type) : viralKindSpec(kind).label, ...(sizeMm ? { sizeMm } : {}) }
}

const think: StoryEngine['think'] = (input) => clean('点子没想成，请再试一次', () => withTemp(async (dir) => {
  const photos = (await viewsOf(input.product.photos, dir, 'product')).map((imagePath) => ({ imagePath }))
  const ideas = [] as Awaited<ReturnType<StoryEngine['think']>>
  for (let i = 0; i < 2 && ideas.length < 3; i += 1) {
    const avoid = [...input.avoid, ...ideas.map((idea) => idea.title)]
    const raw = await askJson(WRITER, [{ text: thinkPrompt({ ...input, avoid }) }, ...photos], { eyes: i > 0 && !ideas.length ? WRITES : 'sharp', timeoutMs: 150_000 }).catch((error) => {
      if (i) throw error
      console.warn('[story-video] 点子没想成，换一个模型', redact(error))
    })
    ideas.push(...normalizeIdeas(raw, input.kind, avoid, input.genre))
  }
  if (ideas.length < 3) throw new Error('点子没想成，请再试一次')
  return ideas.slice(0, 3)
}))

/** 写剧本用它，想点子用 sharp：12-27 同一条手链四个模型比过，默认的常写成英文、漏声调、点子都是套路 */
const WRITES = 'judge' as const

/** 换一个模型、只给它看台词和画面，不给点子。返回要改的地方；没看成返回 null（不挡着往下做） */
async function reviewScript(input: StoryBrief, script: Script): Promise<string[] | null> {
  const raw = await askJson(CHECKER, [{ text: reviewPrompt({ ...input, ...script }) }], { eyes: 'sharp', timeoutMs: 90_000 }).catch((error) => void console.warn('[story-video] 剧本没看成', redact(error)))
  const marks = ['clear', ...(input.voice === 'narrate' ? ['told'] : []), ...(script.shots.some((shot) => shot.part === 'reveal') ? ['surprise', 'needed', 'laugh', 'quiet'] : []), 'gripping', 'natural', 'filmable']
  if (!raw || !marks.every((key) => typeof raw[key] === 'boolean')) return null
  if (marks.every((key) => raw[key])) return []
  const fixes = (Array.isArray(raw.fixes) ? raw.fixes : []).map((fix: unknown) => String(fix ?? '').trim().slice(0, 300)).filter(Boolean).slice(0, 4)
  return fixes.length ? fixes : ['A viewer who sees it once does not understand it: say in the lines who, what, why and how it ends.']
}

const write: StoryEngine['write'] = (input) => clean('分镜没写成，请再试一次', () => withTemp(async (dir) => {
  // 短剧写完要给「没看过的人」看一遍，说不清讲了什么就照意见改，最多改两次
  const polish = async (raw: unknown, script: Script): Promise<Script> => {
    if (input.kind !== 'drama') return script
    let best = { raw, script, faults: 9 }
    let next = best
    for (let round = 0; round < 3; round += 1) {
      const fixes = await reviewScript(input, next.script)
      if (!fixes) return next.script === script ? script : best.script
      if (!fixes.length) return next.script
      if (fixes.length < best.faults) best = { ...next, faults: fixes.length }
      if (round === 2 || input.mayGoOn?.() === false) break
      console.warn('[story-video] 剧本看不太懂，照意见改', fixes.join(' | ').slice(0, 400))
      const again = await askJson(WRITER, [...parts, { text: rewritePrompt(best.raw, fixes) }], { eyes: WRITES, timeoutMs: 180_000 }).catch((error) => void console.warn('[story-video] 没改成', redact(error)))
      const made = again ? normalizeScript(again, input).script : undefined
      if (!made) break
      next = { raw: again, script: made, faults: 9 }
    }
    return best.script
  }
  const parts = [{ text: writePrompt(input) }, ...(await viewsOf(input.product.photos, dir, 'product')).map((imagePath) => ({ imagePath }))]
  const first = await askJson(WRITER, parts, { eyes: WRITES, timeoutMs: 180_000 }).catch((error) => void console.warn('[story-video] 分镜没写成，换一个模型', redact(error)))
  const one = normalizeScript(first, input)
  if (one.script) return await polish(first, one.script)
  console.warn('[story-video] 分镜要重写', one.issues.join(' | ').slice(0, 400))
  const second = await askJson(WRITER, first ? [...parts, { text: rewritePrompt(first, one.issues) }] : parts, { eyes: first ? WRITES : 'sharp', timeoutMs: 180_000 })
  let [raw, two] = [second, normalizeScript(second, input)]
  if (!two.script && raw && two.issues.length <= 3) {
    // 只差一两处：再给一次机会，别让整件事白做
    raw = await askJson(WRITER, [...parts, { text: rewritePrompt(raw, two.issues) }], { eyes: WRITES, timeoutMs: 180_000 }).catch(() => null)
    if (raw) two = normalizeScript(raw, input)
  }
  if (two.script) return await polish(raw, two.script)
  console.warn('[story-video] 分镜还是不行', two.issues.join(' | ').slice(0, 400))
  throw new Error(two.issues.every((issue) => /too long/.test(issue)) ? '台词写得太长，一个镜头说不完，请再试一次' : '分镜没写成，请再试一次')
}))

const translate: StoryEngine['translate'] = ({ line, from, language }) => clean('没翻译成，请再试一次', async () => {
  for (const second of [false, true]) {
    const out = String((await askJson(WRITER, [{ text: translatePrompt(line, from, language) }], { second, timeoutMs: 60_000 }))?.out ?? '').replace(/\s+/g, ' ').replace(/^["“”\s]+|["“”\s]+$/g, '').slice(0, 300)
    if (out && (from === 'zh' ? !foreignLine(out, language) : /[\u4e00-\u9fff]/.test(out))) return { ...line, [from === 'zh' ? 'text' : 'zh']: out } as StoryLine
  }
  throw new Error('没翻译成，请再试一次')
})

/* ------------------------------------------------------------------ 出图 */

/** 12-27 试拍四条都是它画的，换成便宜的商品会走样 */
const IMAGE_MODEL = 'gemini-nano-banana-3'
/** 用户停了、换人登录了：钱还没花就别花 */
const goOn = (input: Pick<StoryBrief, 'mayGoOn'>) => {
  if (input.mayGoOn && !input.mayGoOn()) throw Object.assign(new Error('已经停止，没有再花钱'), { refused: true, maybePaid: false })
}
async function paint(input: Pick<StoryBrief, 'mayGoOn'>, prompt: string, imagePaths: string[], outPath: string) {
  const credentials = await deps.credentials()
  const temp = `${outPath}.part.png`
  await mkdir(dirname(outPath), { recursive: true })
  const task = { credentials, prompt, imagePaths, aspectRatio: '9:16', outputPath: temp, uploadKeyPrefix: 'story-video' }
  try {
    goOn(input)
    // 刚超时过的（可能已经扣钱）不许换到另一家再买一张，还用原来这家
    if (hasXibapi(credentials) && isXibapiResting(IMAGE_MODEL)) await generateWithXibapi({ ...task, model: IMAGE_MODEL })
    else await deps.draw({ ...task, xibapiModel: IMAGE_MODEL })
    await rm(outPath, { force: true })
    await rename(temp, outPath)
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

const drawCast: StoryEngine['drawCast'] = (input) => clean('人物没画成', () => paint(input, castPrompt(input), [], input.outPath))

const drawShot: StoryEngine['drawShot'] = (input) => clean('分镜没画成', async () => {
  const people = input.cast.filter((one) => input.shot.cast.includes(one.id) && one.path)
  const photos = input.shot.product === 'none' ? [] : input.product.photos.slice(0, 2)
  const refs = [...people.map((one) => one.path!), ...photos]
  const prompt = shotPrompt({ ...input, people, photos: photos.length })
  if (input.shot.product !== 'morph') {
    await paint(input, prompt, refs, input.outPath)
    return { images: 1 }
  }
  if (!input.lastOutPath) throw new Error('分镜没画成，请再试一次')
  await paint(input, prompt, refs, input.lastOutPath)
  // 尾帧的钱已经花了：告诉调用的地方画成了几张
  await paint(input, firstPrompt(input), [input.lastOutPath], input.outPath).catch((error) => { throw Object.assign(error as Error, { images: 1 }) })
  return { images: 2 }
})

/* ------------------------------------------------------------------ 出视频 */

/** 试过的只有 Omni 说越南语自然；Veo 也自带人声。MiniMax 没试过，不拿来说话 */
const canSpeak = (spec: VideoModelSpec) => spec.family === 'Omni' || spec.family === 'Veo'
export const fitsShot = (spec: VideoModelSpec, shot: StoryShot) => (shot.line?.mode !== 'speak' || canSpeak(spec)) && (shot.product !== 'morph' || spec.lastFrame)

async function videoModels() {
  const { models, defaultModelId } = deps.models(await deps.credentials())
  const available = new Set(models.map((model) => model.id))
  const ordered = MODEL_ORDER.filter((id) => available.has(id))
  if (ordered.length) return ordered
  const spec = findVideoModelSpec(defaultModelId)
  if (spec && canSpeak(spec) && spec.lastFrame) return [spec.id]
  throw new Error('没有能用的视频模型，请到「设置 → 模型与 AI」打开 Omni Flash')
}

/** 首帧、尾帧统一成 1080×1920。小扳手直接收图；别家只收网址，要先传七牛 */
async function frameUrl(path: string, spec: VideoModelSpec) {
  const image = sharp(await readFile(path)).flatten({ background: '#ffffff' }).resize(1080, 1920, { fit: 'cover' }).jpeg({ quality: 94 })
  if (spec.platform === 'xibapi' && !spec.urlOnly) return `data:image/jpeg;base64,${(await image.toBuffer()).toString('base64')}`
  return await withTemp(async (dir) => {
    const out = join(dir, 'frame.jpg')
    await image.toFile(out)
    // 还没交给平台，一分钱没花：记成「没收」，流程会换个不用网址的平台接着拍
    return await toPublicUrlViaQiniu(await deps.credentials(), out, 'cloud-video-input/story-video').catch((error) => {
      console.warn('[story-video] 首帧没传上七牛', redact(error))
      throw Object.assign(new Error('图片没传上去，请到「设置 → 模型与 AI」检查七牛云'), { refused: true, maybePaid: false })
    })
  })
}

/** E0006「当前服务受到访问限制」：平台退回了，没扣钱，可以再交一次 */
const LIMITED = /E0006|访问限制/
export function submitError(error: unknown): Error {
  const raw = String((error as Error)?.message || error)
  const refused = LIMITED.test(raw) || (!maybeSubmitted(error) && (isRefusal(error) || /HTTP \d{3}|违规|拒绝/.test(raw)))
  const out = plainError(error, '视频没提交成')
  if (refused) return Object.assign(new Error(out.message), { refused: true, maybePaid: false })
  if (maybeSubmitted(error)) return Object.assign(new Error('提交时断了，可能已经扣费，没有自动重拍'), { unsure: true, maybePaid: true })
  return neverConnected(error) ? new Error('连不上视频平台，请检查网络') : out
}

const submitVideo: StoryEngine['submitVideo'] = async (input) => {
  const spec = findVideoModelSpec(input.modelId)
  if (!spec) throw Object.assign(new Error('没有这个视频模型，请换一个'), { refused: true })
  if (!fitsShot(spec, input.shot)) throw Object.assign(new Error(input.shot.product === 'morph' ? '这个视频模型不能从一张图变到另一张图' : '这个视频模型不能让人物开口说话'), { refused: true })
  const morph = input.shot.product === 'morph'
  if (morph && !input.lastPath) throw new Error('没有变成商品后的那张图，请先重画这个镜头')
  const [credentials, firstFrameUrl, lastFrameUrl] = await clean('首帧图没准备好', async () => [await deps.credentials(), await frameUrl(input.path, spec), morph ? await frameUrl(input.lastPath!, spec) : undefined] as const)
  // 用户把台词改长了：按新台词多拍几秒，不然话说不完
  const durationSec = Math.max(storyTakeSeconds(input.shot), input.shot.line?.mode === 'speak' ? Math.min(15, Math.ceil(lineSeconds(input.shot.line, input.language))) : 0)
  goOn(input)
  let taskId: string | undefined
  try {
    ({ taskId } = await deps.submit({ credentials, spec, params: { prompt: videoPrompt(input), firstFrameUrl, lastFrameUrl, durationSec, resolution: spec.defaultResolution, aspectRatio: '9:16' } }))
  } catch (error) {
    console.warn('[story-video] 视频没提交成', redact(error))
    throw submitError(error)
  }
  if (!taskId) throw Object.assign(new Error('平台没有给任务编号，可能已经扣费，没有自动重拍'), { unsure: true, maybePaid: true })
  return taskId
}

const queryVideo: StoryEngine['queryVideo'] = ({ modelId, taskId }) => clean('查不到视频进度', async () => {
  const { status, url, error } = await deps.query({ credentials: await deps.credentials(), modelId, taskId })
  if (status === 'failed') return { status, error: plainError(error, '平台没拍成').message, ...(/查不到这个任务/.test(String(error ?? '')) ? { gone: true } : {}) }
  return status === 'succeeded' && url ? { status: 'done' as const, url } : { status: 'running' as const }
})

const download: StoryEngine['download'] = async (url, path) => {
  let linkGone = false
  return await clean('视频没下载成', async () => {
  const temp = `${path}.part`
  await mkdir(dirname(path), { recursive: true })
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(180_000) })
    linkGone = [403, 404, 410].includes(res.status)
    if (!res.ok || !res.body) throw new Error(linkGone ? '下载地址已经失效' : '视频没下载成')
    // 边下边写，不整条放进内存
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(temp))
    const { durationSec } = await probeMedia(temp).catch(() => ({ durationSec: 0 }))
    if (!(durationSec > 0.5)) throw new Error('下载的视频打不开')
    await rm(path, { force: true })
    await rename(temp, path)
    return { sec: durationSec }
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
  }).catch((error) => { throw linkGone ? Object.assign(error as Error, { linkGone: true }) : error })
}

export const storyEngine: StoryEngine = {
  product, think, write, translate, drawCast, drawShot, checkImage, videoModels, submitVideo, queryVideo, download, checkTake,
  compose: (input) => clean('成片没合成', () => compose(input)),
  checkFinal,
}
