/**
 * 首图图库：每款先画好、挑好的图存着，拍视频时取，一张图只用在一条视频里。
 * 这里只有类型和算法（纯函数）；存取在 main/modules/viral-shoot/imageStock.ts。
 *
 * 图按「组」取：一组 = 同一个人、同一个场景的 1～3 张，整组给一条视频。
 * 没有确认过是同一个人、同一个场景的，挑图时就拆成单张，各拍各的，所以取出来的两张一定对得上。
 */
import { sameFootage } from './publishGuard'
import type { ViralKind } from './viralKinds'
import { isWornAction, MAX_ONE_TAKE_SEC, type ViralReferenceSource, type ViralShot, type ViralShotAction, type ViralShotCard } from './viralShoot'

/** 待挑 / 合格 / 已占用 / 已用 / 丢弃 */
export type ViralStockStatus = 'pending' | 'ready' | 'reserved' | 'used' | 'discarded'
export type ViralStockDistance = 'close' | 'mid' | 'far'

export type ViralStockImage = {
  id: string
  groupId: string
  /** 哪次补画出来的 */
  batchId: string
  createdAt: number
  productId: string
  productName: string
  kind: ViralKind
  /** 摆法 */
  pose: ViralShotAction
  distance: ViralStockDistance
  scene: string
  outfit: string
  light: string
  /** 参考编号，和任务上的 sourceRef 是同一个 */
  referenceId?: string
  /** 图库里自己留的一份参考视频 */
  referencePath?: string
  source?: ViralReferenceSource
  /** 来源镜头：照它拍视频。丢弃的、用过很久的不留，省得文件越存越大 */
  shot?: ViralShot
  /** 这个画面在原片里的每一段，先后照原片。老图没有 */
  shots?: ViralShot[]
  /** 原片开头就是这个画面 */
  opening?: true
  card?: Omit<ViralShotCard, 'shots'>
  /** 没过第一关的只记一笔、没有文件 */
  path?: string
  /** 画面指纹，和最近的成片比像不像 */
  look?: string
  box?: [number, number, number, number]
  bottom?: number
  /** 背景和原片很像，发之前要给人看 */
  near?: true
  /** 光线不像原片，只提醒 */
  lightOff?: true
  /** 第二关（和真货放大比）过了，等人看一眼；doubt 是软件觉得哪里可能不一样 */
  picked?: { at: number; doubt?: string }
  /** 挑图结论；detail 是哪里不一样的原话，停款的原因按 reason 归类 */
  verdict?: { ok: boolean; reason: string; at: number; by?: string; detail?: string }
  status: ViralStockStatus
  /** 不是挑图没过、而是别的原因丢掉的 */
  dropped?: string
  /** 用在哪条任务 */
  jobId?: string
  takenAt?: number
  usedAt?: number
}

export const STOCK_DAY_MS = 86_400_000
/** 同一款多少天内「摆法 + 场景」不重复 */
export const STOCK_REPEAT_MS = 7 * STOCK_DAY_MS
/** 和最近多少天的成片比像不像 */
export const STOCK_LOOK_MS = 14 * STOCK_DAY_MS
/** 常备几天的量 */
export const STOCK_DAYS = 2
/** 连着这么多张都不合格就停 */
export const STOCK_STOP_AFTER = 20
/** 同一天连着这么多张款式或大小画错：今天先停，明天换参考自动再试 */
export const STOCK_PAUSE_AFTER = 6
/** 同一天画满这么多张、合格的不到一成：今天也先停。中间碰巧过了一张，上面那条就重新数，一直停不下来（A-264、A-286，12-27） */
export const STOCK_LOW_AFTER = 10
/** 一条视频最多几个画面（几张图）；一个画面可以来回切好几次 */
export const STOCK_MAX_SHOTS = 3
/** 合格率看最近多少张 */
const RATE_WINDOW = 40
/** 一条片子至少、最多这么长 */
export const FILM_MIN_SEC = 6
const FILM_MAX_SEC = 15
/** 一张图合起来最多这么长：留半秒掐头去尾，正好在一条视频里剪完 */
const IMAGE_MAX_SEC = MAX_ONE_TAKE_SEC - 0.5
/** 一段再短就看不清了 */
const PART_MIN_SEC = 0.6

const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export const stockCombo = (image: Pick<ViralStockImage, 'pose' | 'scene'>) => `${image.pose}|${plain(image.scene)}`
const taken = (image: ViralStockImage) => image.status === 'reserved' || image.status === 'used'
export const stockDayStart = (now: number) => new Date(now).setHours(0, 0, 0, 0)

export const stockDistance = (shot: Pick<ViralShot, 'action' | 'closePct'>): ViralStockDistance =>
  shot.closePct === undefined ? (isWornAction(shot.action) ? 'mid' : 'close') : shot.closePct >= 60 ? 'close' : shot.closePct >= 30 ? 'mid' : 'far'

/** 指纹转成两个 32 位数，比几千张也不卡。flat 太平的画面不算像；odd 不是标准写法的，退回原来的比法 */
type Print = { hi: number; lo: number; flat?: true; odd?: string }
const bits = (value: number) => {
  let n = value - ((value >>> 1) & 0x55555555)
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333)
  return Math.imul((n + (n >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24
}
const prints = new Map<string, Print>()
function printOf(look: string): Print {
  let print = prints.get(look)
  if (!print) {
    if (/^[0-9a-f]{16}$/i.test(look)) {
      print = { hi: parseInt(look.slice(0, 8), 16) | 0, lo: parseInt(look.slice(8), 16) | 0 }
      const ones = bits(print.hi) + bits(print.lo)
      if (ones < 8 || ones > 56) print.flat = true
    } else print = { hi: 0, lo: 0, odd: look }
    if (prints.size >= 20_000) prints.clear()
    prints.set(look, print)
  }
  return print
}
const printsOf = (looks: Array<string | undefined>) => [...new Set(looks)].flatMap((look) => (look ? [printOf(look)] : [])).filter((print) => !print.flat)
const hex = (print: Print) => print.odd ?? [print.hi, print.lo].map((half) => (half >>> 0).toString(16).padStart(8, '0')).join('')
/** 和发布前查重 sameFootage 的结果必须一样（测试里有对照），那边改了线这里也要改 */
const samePrint = (a: Print, b: Print) => {
  if (a.odd !== undefined || b.odd !== undefined) return sameFootage([hex(a), hex(a)], [hex(b), hex(b)])
  return !a.flat && !b.flat && bits(a.hi ^ b.hi) + bits(a.lo ^ b.lo) <= 6
}
/** 两张图是不是几乎一样：和发布前查重用同一种指纹、同一条线 */
export const looksAlike = (a?: string, b?: string) => Boolean(a && b && samePrint(printOf(a), printOf(b)))

const seconds = (shot: ViralShot) => shot.endSec - shot.startSec
/**
 * 原片镜头很多，图库的片子只拍 1～3 个画面：开头那个一定留（刷到的人先看到它），其余先要摆法或远近不一样的，再看时长。
 * 留下的画面在原片里出现过几段就留几段，先后照原片。
 * 同一画面的几段照一张图、一种拍法来（开头照第一段，别的照最长的一段），这样能从一条视频里剪；「戴上」一条片里只演一次。
 */
export function stockShots(shots: ViralShot[], max = STOCK_MAX_SHOTS): ViralShot[] {
  if (!shots.length) return []
  const setups = [...new Set(shots.map((shot) => shot.setup))].map((setup, index) => {
    const parts = shots.filter((shot) => shot.setup === setup)
    const main = index ? parts.reduce((best, shot) => (seconds(shot) > seconds(best) ? shot : best)) : parts[0]!
    return { main, parts: main.action === 'puton' ? [main] : parts, sec: parts.reduce((sum, shot) => sum + seconds(shot), 0) }
  })
  const [opening, ...others] = setups
  const kept = [opening!]
  while (kept.length < max && others.length) {
    const same = ({ main }: (typeof setups)[number]) => Number(kept.some((one) => sameView(one.main, main)))
    others.sort((a, b) => same(a) - same(b) || b.sec - a.sec)
    kept.push(others.shift()!)
  }
  return shots.flatMap((shot) => kept.flatMap(({ main, parts }) => (parts.includes(shot) ? [{ ...main, id: shot.id, startSec: shot.startSec, endSec: shot.endSec }] : [])))
}

/** 同一大类摆法、同样远近：画出来几乎是同一张 */
const sameView = (a: ViralShot, b: ViralShot) => stockPoseGroup(a.action) === stockPoseGroup(b.action) && stockDistance(a) === stockDistance(b)
/**
 * 换过动作的画面，换完和别的画面同摆法、同远近，就是同一张图拍两遍：去掉，少画一张、少拍一条，
 * 时长给它前面那个画面。开头不去；「戴上」只演一次，不给它加长。没有要去掉的原样返回
 */
export function withoutRepeats(shots: ViralShot[]): ViralShot[] {
  const views = new Map(shots.map((shot) => [shot.setup, shots.find((item) => item.setup === shot.setup)!]))
  for (const [setup, shot] of [...views]) if (shot.calm && setup !== shots[0]!.setup && [...views.values()].some((other) => other !== shot && sameView(other, shot))) views.delete(setup)
  if (shots.every((shot) => views.has(shot.setup))) return shots
  const kept: ViralShot[] = []
  for (const shot of shots) {
    const last = kept.at(-1)
    if (views.has(shot.setup)) kept.push({ ...shot })
    else if (last && last.action !== 'puton') last.endSec += seconds(shot)
  }
  return kept
}

/** 每段多长：整体按同一个比例缩放，快慢照原片；一张图合起来不超过一条视频能拍的长度，太短的一段补到看得清 */
function paced(parts: Array<{ setup: number; sec: number }>) {
  const total = parts.reduce((sum, part) => sum + part.sec, 0)
  const want = Math.min(FILM_MAX_SEC, Math.max(FILM_MIN_SEC, total))
  let out = parts.map((part) => Math.max(PART_MIN_SEC, (part.sec * want) / total))
  // 补长的、封顶的多占少占的，再摊给别的段
  for (let round = 0; round < 20; round += 1) {
    for (const setup of new Set(parts.map((part) => part.setup))) {
      const own = out.reduce((sum, sec, i) => sum + (parts[i]!.setup === setup ? sec : 0), 0)
      if (own > IMAGE_MAX_SEC) out = out.map((sec, i) => (parts[i]!.setup === setup ? Math.max(PART_MIN_SEC, (sec * IMAGE_MAX_SEC) / own) : sec))
    }
    const now = out.reduce((sum, sec) => sum + sec, 0)
    if (now <= FILM_MAX_SEC + 0.01) break
    out = out.map((sec) => Math.max(PART_MIN_SEC, (sec * FILM_MAX_SEC) / now))
  }
  return out
}

/**
 * 照取出来的图拼拍法：画面、镜头从 1 编号，第几张图就是第几个画面。
 * 一张图的几段都从同一条视频里剪，所以一条片子最多拍 STOCK_MAX_SHOTS 条视频，和切几次没有关系。
 * 以前入库的图只记了一段，照老办法平均分。
 */
export function stockCard(images: ViralStockImage[]): ViralShotCard {
  const card = images[0]!.card!
  if (!images.every((image) => image.shots?.length)) {
    const each = FILM_MIN_SEC / images.length
    return { ...card, shots: images.map((image, index) => ({ ...image.shot!, id: `s${index + 1}`, setup: index + 1, endSec: Math.max(image.shot!.endSec, image.shot!.startSec + each) })) }
  }
  const parts: Array<{ shot: ViralShot; setup: number; sec: number }> = []
  const all = images.flatMap((image, index) => image.shots!.map((shot) => ({ shot, setup: index + 1, sec: seconds(shot) }))).sort((a, b) => a.shot.startSec - b.shot.startSec)
  for (const part of all) {
    const last = parts.at(-1)
    // 中间没有切走的，本来就是一条视频连着放
    if (last?.setup === part.setup) last.sec += part.sec
    else parts.push(part)
  }
  const lengths = paced(parts)
  return { ...card, shots: parts.map(({ shot, setup }, index) => ({ ...shot, id: `s${index + 1}`, setup, endSec: shot.startSec + lengths[index]! })) }
}

/** 摆法的四大类，和 viralLikeness.ts 的分法一致：手碰着和只戴着是一类 */
export const stockPoseGroup = (action: ViralShotAction) => (action === 'compare' ? 'both' : action === 'tray' ? 'box' : isWornAction(action) ? 'worn' : 'hand')

/** 开头缺了：原片开头那张没画成、没挑过，或和它不是同一个地方被拆开了。照样能拍，但排在最后。老图没记，不算缺 */
export const stockNoOpening = (group: ViralStockImage[]) => group.some((image) => image.shots?.length) && !group.some((image) => image.opening)

/** 字幕里说得出动作的词，和片里要有的镜头。只认说死了的，拿不准的不算 */
const CAPTION_MOVES: Array<{ words: RegExp; ok: (shot: ViralShot) => boolean; hand?: true }> = [
  {
    hand: true, ok: (shot) => !isWornAction(shot.action) && shot.action !== 'tray' || shot.action === 'compare',
    words: /(?<!\p{L})(?:(?:xòe|xoè|mở|ngửa|nghiêng|xoay|lắc|lật|vẫy)\s+(?:cổ\s+|lòng\s+)?(?:bàn\s+)?tay|(?:trên|trong)\s+(?:lòng\s+)?(?:bàn\s+)?tay|lòng\s+bàn\s+tay)(?!\p{L})|\b(?:(?:open|tilt|turn|shake) (?:my|your) (?:hand|palm|wrist)|(?:in|on) (?:my|your) (?:hand|palm)|(?:telapak|tapak|di|buka|miringkan|putar|goyangkan) tangan)\b|พลิกมือ|หมุนมือ|แบมือ|บนมือ|ในมือ|ฝ่ามือ/iu,
  },
  {
    ok: (shot) => isWornAction(shot.action),
    words: /(?<!\p{L})(?:(?:nghiêng|quay|lắc|xoay)\s+đầu|vén\s+tóc)(?!\p{L})|\b(?:(?:tilt|turn|shake) (?:my|your) head|(?:miringkan|gelengkan|goyangkan) kepala|selipkan rambut)\b|เอียงหัว|หันหัว|ส่ายหัว|ทัดผม/iu,
  },
  {
    ok: (shot) => shot.action === 'tray',
    words: /(?<!\p{L})(?:mở\s+hộp|trong\s+hộp|trên\s+khay)(?!\p{L})|\b(?:open (?:the|this) box|in the box|unboxing|buka kotak|dalam kotak)\b|เปิดกล่อง|ในกล่อง/iu,
  },
]
/** 字幕说的动作片里没有（A-68：片里戴在耳朵上，字幕写「摊开手」）。戒指、手链戴着手就在画面里，挂绳、别的商品用着就拿在手上，不查手 */
const HAND_KINDS: ViralKind[] = ['ring', 'bracelet', 'phone_strap', 'other']
export const stockCaptionOff = (line: string, shots: ViralShot[], kind?: ViralKind) =>
  CAPTION_MOVES.some(({ words, ok, hand }) => !(hand && kind && HAND_KINDS.includes(kind)) && words.test(line.normalize('NFC')) && !shots.some(ok))

export function stockGroups(images: ViralStockImage[]): ViralStockImage[][] {
  const groups = new Map<string, ViralStockImage[]>()
  for (const image of images) {
    const group = groups.get(image.groupId)
    if (group) group.push(image)
    else groups.set(image.groupId, [image])
  }
  return [...groups.values()]
}

/** 全店同一种摆法一天最好不超过几组：挑参考时到了就先选别的摆法。不拦取图：取图时用得少的摆法先用 */
export const stockPoseLimit = (images: number) => Math.max(2, Math.floor(images / 3))

export type StockPickInput = {
  productId: string
  now: number
  /** 全店今天要出几条。以前按它卡摆法占比，现在不卡了，留着不影响调用 */
  dailyCount: number
  /** 指定取哪一组；规则照样要过 */
  groupId?: string
  /** 这些参考先不用 */
  avoidRefs?: string[]
  /** 不是图库出的成片，最近 14 天的画面指纹 */
  looks?: string[]
}

const isRecent = (image: ViralStockImage, now: number) => taken(image) && (image.takenAt ?? 0) > now - STOCK_REPEAT_MS
const looksOf = (images: ViralStockImage[], now: number) => images.flatMap((image) => (taken(image) && image.look && (image.takenAt ?? 0) > now - STOCK_LOOK_MS ? [image.look] : []))
const readyGroups = (mine: ViralStockImage[]) => stockGroups(mine.filter((image) => image.status === 'ready')).sort((a, b) => a[0]!.createdAt - b[0]!.createdAt)
const refsOf = (images: ViralStockImage[]) => images.flatMap((image) => image.referenceId ?? [])

/** 不能再碰的：同款 7 天内的参考、摆法加场景，和全店 14 天内的画面 */
type Taboo = { refs: Set<string>; combos: Set<string>; looks: Print[] }
const tabooOf = (used: ViralStockImage[], refs: string[] = [], looks = printsOf(used.map((image) => image.look))): Taboo => ({ refs: new Set([...refs, ...refsOf(used)]), combos: new Set(used.map(stockCombo)), looks })

/** 这一组现在为什么不能用；能用是 undefined */
function blocked(group: ViralStockImage[], taboo: Taboo) {
  if (group.some((image) => image.referenceId && taboo.refs.has(image.referenceId))) return '参考最近用过'
  if (group.some((image) => taboo.combos.has(stockCombo(image)))) return '7 天内拍过同样的摆法和场景'
  if (printsOf(group.map((image) => image.look)).some((print) => taboo.looks.some((look) => samePrint(look, print)))) return '和最近 14 天的成片太像'
  return undefined
}

/** 先用哪组：有原片开头的先用；再看全店今天用得少的摆法先用，一样少的看衣服谁最久没穿，再一样的先画的先用 */
type Habit = { poses: Map<string, number>; outfits: Map<string, number> }
const posesToday = (images: ViralStockImage[], now: number) => {
  const poses = new Map<string, number>()
  const start = stockDayStart(now)
  for (const image of images) if (taken(image) && (image.takenAt ?? 0) >= start) poses.set(image.pose, (poses.get(image.pose) ?? 0) + 1)
  return poses
}
function habitOf(mine: ViralStockImage[], poses: Map<string, number>): Habit {
  const outfits = new Map<string, number>()
  for (const image of mine) if (taken(image)) outfits.set(plain(image.outfit), Math.max(outfits.get(plain(image.outfit)) ?? 0, image.takenAt ?? 0))
  return { poses: new Map(poses), outfits }
}
function bestOf(groups: ViralStockImage[][], { poses, outfits }: Habit) {
  const rank = groups.map((group) => ({ group, late: Number(stockNoOpening(group)), pose: Math.max(...group.map((image) => poses.get(image.pose) ?? 0)), worn: outfits.get(plain(group[0]!.outfit)) ?? 0 }))
  return rank.sort((a, b) => a.late - b.late || a.pose - b.pose || a.worn - b.worn)[0]!.group
}

/** 挑一组。参考、摆法加场景、太像是硬规则；同一种摆法用多了只往后排，没有别的可选时照样用，不因此少拍 */
export function pickStock(images: ViralStockImage[], input: StockPickInput): { images: ViralStockImage[] } | { reason: string } {
  const mine = images.filter((image) => image.productId === input.productId)
  const groups = readyGroups(mine).filter((group) => !input.groupId || group[0]!.groupId === input.groupId)
  if (!groups.length) return { reason: input.groupId ? '这组图已经用掉或不合格' : '这款图库里没有合格的图' }
  const taboo = tabooOf(mine.filter((image) => isRecent(image, input.now)), input.avoidRefs, printsOf([...looksOf(images, input.now), ...(input.looks ?? [])]))
  const reasons = groups.map((group) => blocked(group, taboo))
  const free = groups.filter((_, index) => !reasons[index])
  if (!free.length) return { reason: `这款有 ${groups.length} 组合格的图，现在都不能用：${[...new Set(reasons)].join('；')}` }
  return { images: bestOf(free, habitOf(mine, posesToday(images, input.now))).slice(0, STOCK_MAX_SHOTS) }
}

/** 照 pickStock 的规则一组一组往下取，能取出哪些：和真去取的条数一样 */
function takeable(mine: ViralStockImage[], taboo: Taboo, poses: Map<string, number>, now: number) {
  const habit = habitOf(mine, poses)
  const got: ViralStockImage[][] = []
  let left = readyGroups(mine).filter((group) => !blocked(group, taboo))
  while (left.length) {
    const group = bestOf(left, habit)
    got.push(group)
    for (const image of group) {
      habit.poses.set(image.pose, (habit.poses.get(image.pose) ?? 0) + 1)
      habit.outfits.set(plain(image.outfit), now)
    }
    const next = tabooOf(group)
    left = left.filter((other) => other !== group && !blocked(other, next))
  }
  return got
}

/** 合格的；软件挑过、等人看的先当合格算：没人看的时候不会一直画 */
const passed = (image: ViralStockImage) => (image.verdict ? image.verdict.ok : Boolean(image.picked))
/** 丢弃的只留算合格率、停款、清文件要用的，别的都不要 */
export function slimStockImage(image: ViralStockImage) {
  if (image.status !== 'discarded') return image
  delete image.shot
  delete image.shots
  delete image.card
  delete image.source
  delete image.look
  delete image.box
  delete image.bottom
  delete image.near
  delete image.lightOff
  image.scene = image.outfit = image.light = ''
  return image
}

/** 有结论的图，新的在前。since 之前的不算（换过商品图、重新开的） */
const judged = (images: ViralStockImage[], productId: string, since = 0) => images
  .map((image, index) => ({ image, index }))
  .filter(({ image }) => image.productId === productId && (image.verdict || image.picked) && image.createdAt >= since)
  .sort((a, b) => b.image.createdAt - a.image.createdAt || b.index - a.index)
  .map(({ image }) => image)

const rateOf = (list: ViralStockImage[]) => {
  const recent = list.slice(0, RATE_WINDOW)
  return (recent.filter(passed).length + 1) / (recent.length + 4)
}
const streakOf = (list: ViralStockImage[]) => {
  const good = list.findIndex(passed)
  return good < 0 ? list : list.slice(0, good)
}

/** 没过的原因归成几类：big 太大、design 款式不对，这两类才说明这款不好画；其余是画面上的毛病，重画常常就好 */
export type StockFault = 'big' | 'design' | 'mess' | 'place' | 'loose' | 'blur'
const FAULT_NAME: Record<StockFault, string> = { big: '画得太大', design: '款式画错', mess: '露脸、有字或有别的首饰', place: '背景跑偏', loose: '悬空没夹住', blur: '首饰太小看不清' }
/** 挑图时看不清的，丢掉时写的原因 */
export const STOCK_BLUR_REASON = '图里首饰太小，看不清'
/** 从上往下认：款式的话里常带 face（正面），要先于「露脸」 */
const FAULT_WORDS: Array<[StockFault, RegExp]> = [
  ['place', /background is no longer/i],
  ['loose', /with nothing holding it/i],
  ['blur', new RegExp(STOCK_BLUR_REASON)],
  ['design', /wrong outline|\bis wrong\b|the picture shows|the real (one|piece)|\bmust (each )?(be|have|hang|sit)\b/i],
  ['mess', /\b(face|watermark|logo|text|labels?|captions?|necklaces?|other jewel\w*|worn earring|does not belong)\b/i],
]
/** 几样毛病写在一起的：有太大、款式错就算那一类；认不出来的当款式错 */
export function stockFault(reason: string): StockFault {
  if (/drawn too big/i.test(reason)) return 'big'
  const kinds = reason.split(/\.+\s+/).map((line) => FAULT_WORDS.find(([, words]) => words.test(line))?.[0])
  return kinds.includes('design') ? 'design' : kinds.find(Boolean) ?? 'design'
}
const isDrawnWrong = ({ verdict }: ViralStockImage) => ['big', 'design'].includes(stockFault(verdict!.reason))
/** 原因是写给画图模型的英文，给人看的按类数 */
function faultsLine(failed: ViralStockImage[]) {
  const counts = new Map<StockFault, number>()
  for (const { verdict } of failed) if (verdict!.reason) counts.set(stockFault(verdict!.reason), (counts.get(stockFault(verdict!.reason)) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).map(([kind, count]) => `${FAULT_NAME[kind]} ${count} 张`).join('、')
}
/** 要一直停到人重新打开的 */
function stopOf(failed: ViralStockImage[]) {
  if (failed.length < STOCK_STOP_AFTER) return undefined
  const top = faultsLine(failed)
  return `连着画了 ${failed.length} 张都没有合格的，先停这款。${top ? `没过的原因：${top}。` : ''}换一张清楚的商品图或补上真实尺寸，再重新打开`
}
/** 今天画的合格率太低，说清画了几张、过了几张；不低是 undefined */
function lowOf(list: ViralStockImage[], start: number) {
  const drawn = list.filter((image) => image.createdAt >= start)
  const good = drawn.filter(passed).length
  if (drawn.length < STOCK_LOW_AFTER || good * 10 > drawn.length) return undefined
  return `今天画了 ${drawn.length} 张，${good ? `只有 ${good} 张` : '没有一张'}合格（${faultsLine(drawn.filter((image) => !passed(image)))}），今天先停这款。先到商品库核对真实尺寸、换一张清楚的正面大图，再点重新开始；不处理的话，明天换别的参考自动再试`
}
/** 只停今天的：露脸、有字、背景跑偏这些不算连着画错，也不打断 */
function pauseOf(list: ViralStockImage[], now: number) {
  const start = stockDayStart(now)
  const low = lowOf(list, start)
  if (low) return low
  const failed = streakOf(list)
  const wrong = failed.filter((image) => image.createdAt >= start && isDrawnWrong(image))
  return wrong.length < STOCK_PAUSE_AFTER ? undefined : `今天连着 ${wrong.length} 张画错（${faultsLine(wrong)}），今天先停这款，明天换别的参考自动再试。想现在接着画，就点重新开始`
}

/** 近期合格率。画得少时往 4 张中 1 张靠，免得头一张没过就算成 0 */
export const stockPassRate = (images: ViralStockImage[], productId: string, since = 0) => rateOf(judged(images, productId, since))
/** 最近连着几张不合格 */
export const stockFailStreak = (images: ViralStockImage[], productId: string, since = 0) => streakOf(judged(images, productId, since))
/** 今天先停的说明原因；明天自己放开 */
export const stockPauseReason = (images: ViralStockImage[], productId: string, now: number, since = 0) => pauseOf(judged(images, productId, since), now)
/** 该停的说明原因；不用停是 undefined。只停今天的不算 */
export const stockStopReason = (images: ViralStockImage[], productId: string, since = 0) => stopOf(stockFailStreak(images, productId, since))

export function stockByProduct(images: ViralStockImage[]) {
  const map = new Map<string, ViralStockImage[]>()
  for (const image of images) {
    const mine = map.get(image.productId)
    if (mine) mine.push(image)
    else map.set(image.productId, [image])
  }
  return map
}

export type StockRefillProduct = { productId: string; /** 这款每天几条 */ perDay: number; /** 当天要用的之外，另外多备几条视频的图 */ spare?: number; /** 这款 7 天内拍过的参考（图上记的写法）：照它们画的图现在用不了，不算有货 */ avoidRefs?: string[] }
export type StockRefill = {
  productId: string
  /** 现在能用的有几条视频的量（会撞车、太像的不算） */
  have: number
  /** 还在等挑的有几组 */
  pending: number
  /** 还差几条视频的量 */
  missing: number
  /** 按合格率要画几张 */
  draw: number
  rate: number
  /** 停了的原因；停了就不画 */
  stopped?: string
  /** 新画的要避开：这些摆法加场景 7 天内拍过，或库里已经有 */
  avoid: Array<{ pose: ViralShotAction; scene: string }>
  /** 最近穿过的、图库里已经有的衣服 */
  outfits: string[]
}

/** 今天各款要补画几张 */
export function planStockRefill(images: ViralStockImage[], products: StockRefillProduct[], input: { now: number; days?: number; /** 每条用几张，默认 1 */ perVideo?: number; restarted?: Record<string, number>; looks?: string[] }): StockRefill[] {
  const looks = printsOf([...looksOf(images, input.now), ...(input.looks ?? [])])
  const poses = posesToday(images, input.now)
  const byProduct = stockByProduct(images)
  return products.map(({ productId, perDay, spare = 0, avoidRefs = [] }) => {
    const mine = byProduct.get(productId) ?? []
    const list = judged(mine, productId, input.restarted?.[productId])
    const failed = streakOf(list)
    const recent = mine.filter((image) => isRecent(image, input.now))
    const groups = takeable(mine, tabooOf(recent, avoidRefs, looks), poses, input.now)
    const usable = groups.flat()
    const have = groups.length
    const waiting = mine.filter((image) => image.status === 'pending')
    const pending = stockGroups(waiting).length
    const rate = rateOf(list)
    // 等人看的按合格算，还没挑的按合格率算
    const picked = stockGroups(waiting.filter((image) => image.picked)).length
    const missing = Math.max(0, Math.ceil(perDay * (input.days ?? STOCK_DAYS)) + spare - have)
    const stopped = stopOf(failed) ?? pauseOf(list, input.now)
    const wanted = Math.max(0, Math.ceil(Math.max(0, missing - picked - (pending - picked) * rate) * Math.min(STOCK_MAX_SHOTS, Math.max(1, input.perVideo ?? 1)) / rate - 1e-9))
    // 还没到停的线，也只画到那条线为止：画完看结果再接着
    const room = STOCK_STOP_AFTER - failed.length
    const avoid = new Map([...recent, ...usable, ...waiting].map((image) => [stockCombo(image), { pose: image.pose, scene: image.scene }]))
    return {
      productId, have, pending, missing, rate, draw: stopped ? 0 : Math.min(wanted, room), ...(stopped ? { stopped } : {}), avoid: [...avoid.values()],
      outfits: [...new Set([...waiting, ...usable, ...[...recent].sort((a, b) => (b.takenAt ?? 0) - (a.takenAt ?? 0))].map((image) => image.outfit))],
    }
  })
}
