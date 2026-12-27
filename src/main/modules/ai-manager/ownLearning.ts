/**
 * 「越做越准」的算法，只算不读写：
 * 配方 + 成绩 → 哪种拍法好、哪种不行；审核打回 → 哪条参考少用、哪款要多写一句要求。
 * 只影响选谁先做，不增加条数，也不放宽任何检查。
 */
import type { ProductionResult } from '../../../shared/dailyProduction'
import { LEARN_MIN_ORDERS, LEARN_MIN_VIDEOS, type AiManagerOwnLearning, type OwnRecipe, type RecipeDim, type RecipeLength, type RecipeScene, type RejectReason } from '../../../shared/ownLearning'
import { VIRAL_KINDS, type ViralKind } from '../../../shared/viralKinds'
import type { ReviewRecord } from '../content-hub/types'
import { postedAtOf } from '../mix-studio/postMatch'

const DAY = 86_400_000
export const REJECT_DAYS = 60
export const LEARN_DAYS = 180

/* ------------------------------------------------------------------ 配方 */

const SCENES: Array<[RecipeScene, RegExp]> = [
  ['outdoor', /outdoor|balcony|courtyard|patio|garden|street|户外|阳台/i],
  ['cafe', /caf[eé]|coffee|restaurant|咖啡|餐厅/i],
  ['dressing', /dressing|vanity|wardrobe|梳妆|衣柜/i],
  ['shop', /boutique|jewelry[ -](display|shop|corner)|\bshop\b|studio|商场|店/i],
  ['desk', /\bdesk\b|书桌/i],
  ['bedroom', /bedroom|bedside|卧室/i],
  ['home', /home|house|apartment|living room|sofa|indoor|\broom\b|室内|客厅|家/i],
]
export const sceneOf = (room?: string): RecipeScene | undefined => (room?.trim() ? SCENES.find(([, words]) => words.test(room))?.[0] || 'other' : undefined)
const lengthOf = (sec: number): RecipeLength => (sec <= 8 ? 'short' : sec <= 15 ? 'middle' : 'long')

type PostLike = { id: string; sourceRef?: string; sourceTaskId?: string; sourceShotId?: string; sourceVideoPath?: string }
/** 这条发布是用哪条成片发的：记了来源的直接用；没记的看文件路径里的任务编号。自己从别处拿来的文件就没有配方 */
export function refOfPost(post: PostLike): string {
  if (post.sourceRef) return post.sourceRef
  if (post.sourceTaskId) return `creative:${post.sourceTaskId}${post.sourceShotId ? `:${post.sourceShotId}` : ''}`
  const found = /\/(viral-shoot|story-video|plugin-live-photo|viral-clone)\/([0-9a-f]{8}-[0-9a-f-]{27})\//i.exec(String(post.sourceVideoPath || '').replace(/\\/g, '/'))
  if (!found) return `publish:${post.id}`
  return `${{ 'viral-shoot': 'viral', 'story-video': 'story', 'plugin-live-photo': 'livephoto', 'viral-clone': 'clone' }[found[1]!.toLowerCase()]}:${found[2]}`
}

/** 定时发布都很准：差出这么多的，多半是同一款的另一条（见 postMatch.ts 的实测） */
const SURE_MS = 15_000
/** 视频编号靠不靠得住：平台自己给的、作品列表里同一商品的、发布时间差几秒以内的才算 */
export function sureVideoId(post: { tiktokVideoId?: string; scheduleAt?: string; productId?: string; geelarkShareLink?: string; postCheck?: { status: string } }, hubProducts?: string[]) {
  const id = post.tiktokVideoId || ''
  const at = postedAtOf(id)
  if (!at) return false
  if (post.postCheck?.status === 'posted' || post.geelarkShareLink?.includes(id)) return true
  if (hubProducts?.includes(String(post.productId))) return true
  return Math.abs(at - Date.parse(String(post.scheduleAt || ''))) <= SURE_MS
}

/* ------------------------------------------------------------------ 成绩 */

/** 打底的量：自己的片子还少时，往全店同品类的平均靠 */
const PRIOR_ORDERS = 10
const SCORE_PRIOR = 2
const GOOD_SCORE = 1.3
const BAD_SCORE = 0.7
type Sums = { cost: number; revenue: number; orders: number }

const dimsOf = (recipe: OwnRecipe): Array<[RecipeDim, string | undefined, string?]> => [
  ['reference', recipe.reference],
  ['opening', recipe.opening],
  ...[...new Set(recipe.actions || [])].map((action): [RecipeDim, string] => ['moves', action]),
  ['scene', recipe.scene],
  ['face', recipe.face === undefined ? undefined : recipe.face ? 'yes' : 'no'],
  ['length', recipe.durationSec ? lengthOf(recipe.durationSec) : undefined],
  ['music', recipe.music?.id, recipe.music?.title],
  ['account', recipe.account?.id, recipe.account?.name],
]

/**
 * 每个品类各算各的。
 * 好：出够 3 单、（参考以外）至少 2 条都出过单，回报不低于店里平均，或明显好过自己的其他片子又没低于店里七成。
 * 差：花的钱照自己平均该出 3 单以上了，结果不到七成，回报也不到店里七成。其他都是「还说不准」。
 */
export function recipeResults(input: { recipes: OwnRecipe[]; shops: Partial<Record<ViralKind, Sums>>; now: number }): ProductionResult[] {
  const out: ProductionResult[] = []
  const recipes = uniqueVideos(input.recipes)
  for (const kind of VIRAL_KINDS) {
    const list = recipes.filter((item) => item.kind === kind && item.sure && item.videoId && (item.postedAt || 0) > input.now - LEARN_DAYS * DAY)
    if (!list.length) continue
    const shop = input.shops[kind]
    const shopRoi = shop && shop.cost > 0 ? shop.revenue / shop.cost : 0
    const perOrder = shop && shop.orders > 0 ? shop.cost / shop.orders : 0
    const total = (pick: (item: OwnRecipe) => number | undefined) => list.reduce((sum, item) => sum + (pick(item) || 0), 0)
    const base = perOrder ? (total((item) => item.spend) + perOrder * PRIOR_ORDERS) / (total((item) => item.orders) + PRIOR_ORDERS) : 0
    const groups = new Map<string, ProductionResult & { measured: number; sold: number }>()
    for (const item of list) {
      for (const [dim, key, label] of dimsOf(item)) {
        if (!key) continue
        const id = `${dim}|${key}`
        const group = groups.get(id) || { dim, kind, key, label: '', posted: 0, spend: 0, revenue: 0, orders: 0, roi: 0, verdict: 'early' as const, measured: 0, sold: 0 }
        if (label) group.label = label.slice(0, 60)
        group.posted += 1
        group.measured += (item.spend || 0) > 0 ? 1 : 0
        group.sold += (item.orders || 0) > 0 ? 1 : 0
        group.spend += item.spend || 0
        group.revenue += item.revenue || 0
        group.orders += item.orders || 0
        groups.set(id, group)
      }
    }
    for (const { sold, ...group } of groups.values()) {
      const roi = group.spend > 0 ? group.revenue / group.spend : 0
      const expected = base > 0 ? group.spend / base : 0
      const score = (group.orders + SCORE_PRIOR) / (expected + SCORE_PRIOR)
      let verdict: ProductionResult['verdict'] = 'early'
      if (shopRoi > 0 && group.measured >= LEARN_MIN_VIDEOS[group.dim]) {
        if (group.orders >= LEARN_MIN_ORDERS && sold >= (group.dim === 'reference' ? 1 : 2) && (roi >= shopRoi || (score >= GOOD_SCORE && roi >= shopRoi * BAD_SCORE))) verdict = 'good'
        else if (expected >= LEARN_MIN_ORDERS && score <= BAD_SCORE && roi < shopRoi * BAD_SCORE) verdict = 'bad'
      }
      out.push({ ...group, label: group.label || group.key, spend: Math.round(group.spend), revenue: Math.round(group.revenue), roi: Number(roi.toFixed(2)), ...(base > 0 ? { score: Number(score.toFixed(2)) } : {}), verdict })
    }
  }
  return out.sort((a, b) => b.orders - a.orders || b.spend - a.spend)
}

/** 同一个视频编号只留一行（编号核实过的、有拍法的优先），单数不能算两遍 */
export function uniqueVideos(recipes: OwnRecipe[]): OwnRecipe[] {
  const best = new Map<string, OwnRecipe>()
  const worth = (item: OwnRecipe) => Number(Boolean(item.sure)) * 2 + Number(Boolean(item.opening || item.reference))
  for (const item of recipes) if (item.videoId && (!best.has(item.videoId) || worth(item) > worth(best.get(item.videoId)!))) best.set(item.videoId, item)
  // 重复的那行还要留着认参考（打回时要用），只是不再带成绩
  return recipes.map((item) => (!item.videoId || best.get(item.videoId) === item ? item : { ...item, videoId: undefined, postedAt: undefined, sure: undefined, spend: 0, revenue: 0, orders: 0 }))
}

/** 看得出好坏的才用来排先后：1 往前、-1 往后、0 不动 */
export const leaning = (result?: Pick<ProductionResult, 'verdict'>) => (result?.verdict === 'good' ? 1 : result?.verdict === 'bad' ? -1 : 0)

/* ------------------------------------------------------------------ 打回 */

/** 一句话可能说了几件事，逐句认；先认最具体的 */
const REASON_WORDS: Array<[RejectReason, RegExp]> = [
  ['face', /换脸|换了?个?人|另一个人|两个人|同一张脸|同一个人|不是一个人|脸(变|不一样)/],
  ['background', /背景|窗帘|墙|房间|换了?场景/],
  ['pieces', /[两三四2-4]只耳环|(戴|放)着?一只|再拿一只|多(出|了|戴)+一?(只|对|条项链)|少(了|掉)?一?(只|对)|一颗吊坠变成|变成两(条|颗)|双链|忽有忽无|不要戴项链|多件|少件|件数|数量/],
  ['size', /(太|偏|过)(大|小)|变(大|小)|大小(不|变)|尺寸/],
  ['material', /材质|光面|水钻|碎钻|小钻|镶(满|钻)|没有钻|一颗钻|发(白|红|黑|黄)|颜色|塑料|素(圈|金)/],
  ['hands', /手(乱|突然|抖|指(变|多|挡|按))|另一只手|扫过|挡住|跳到|动作|手势|按在/],
  ['design', /款式|变形|变成|长出|多长|断(开|了|掉|链)|碎掉|飘带|珠子|叶片|形状|不一样|不像|不是一款|和(商品|实物)/],
]
const FINE = /款式对|都?一致|没看出|大小稳|没挡|可以$/
const TAG_REASONS: Record<string, RejectReason> = { product_mismatch: 'design', weird_motion: 'hands' }

export function rejectReasons(note?: string, tag?: string): RejectReason[] {
  const found = new Set<RejectReason>()
  for (const part of String(note || '').split(/[，。；、;,.!！\n]+/)) {
    if (!part.trim() || FINE.test(part)) continue
    const hit = REASON_WORDS.find(([, words]) => words.test(part))
    if (hit) found.add(hit[0])
  }
  if (found.size) return [...found]
  return note?.trim() || tag ? [TAG_REASONS[tag || ''] || 'other'] : []
}

export type Rejection = { ref: string; productId?: string; at: number; reasons: RejectReason[]; note?: string }
/** 你打回的 + Claude 看过说不行、你也没放行的。没写原因就丢掉的可能只是清理，不算 */
export function rejectionsFrom(records: ReviewRecord[], now: number): Rejection[] {
  return records.flatMap((item): Rejection[] => {
    const mine = (item.decision === 'redo' || item.decision === 'discarded') && item.by !== 'auto'
    const claude = item.claude && !item.claude.ok && !item.claude.look && item.decision !== 'approved' ? item.claude : undefined
    const at = (mine ? item.decidedAt : claude?.at) || 0
    if ((!mine && !claude) || at < now - REJECT_DAYS * DAY) return []
    const note = (mine && item.note) || claude?.why
    const reasons = rejectReasons(note, mine ? item.reason : undefined)
    return reasons.length ? [{ ref: item.ref, productId: item.productId, at, reasons, note }] : []
  }).sort((a, b) => b.at - a.at)
}

/** 连着打回几次就少用、不用；不用要至少两款都这样，免得把一款自己的毛病算到参考头上 */
const LESS_AFTER = 2
const STOP_AFTER = 3
/** 中间通过过一条就重新数；超过 60 天的打回不再算 */
export function avoidReferences(records: ReviewRecord[], recipes: OwnRecipe[], now: number): Map<string, 'less' | 'stop'> {
  const known = new Map(recipes.map((item) => [item.ref, item]))
  const rejected = new Map(rejectionsFrom(records, now).map((item) => [item.ref, item]))
  const history = new Map<string, Array<{ at: number; bad: boolean; productId?: string }>>()
  for (const record of records) {
    const recipe = known.get(record.ref)
    const back = rejected.get(record.ref)
    // 自动通过的不算你点过头
    if (!recipe?.reference || (!back && (record.decision !== 'approved' || record.by === 'auto'))) continue
    const list = history.get(recipe.reference) || []
    list.push({ at: back?.at || record.decidedAt || 0, bad: Boolean(back), productId: record.productId || recipe.productId })
    history.set(recipe.reference, list)
  }
  const out = new Map<string, 'less' | 'stop'>()
  for (const [reference, list] of history) {
    list.sort((a, b) => b.at - a.at)
    const passed = list.findIndex((item) => !item.bad)
    const run = passed < 0 ? list : list.slice(0, passed)
    if (run.length >= STOP_AFTER && new Set(run.map((item) => item.productId)).size >= 2) out.set(reference, 'stop')
    else if (run.length >= LESS_AFTER) out.set(reference, 'less')
  }
  return out
}

/** 打回的参考并进成绩里：没发出去过的也要有一行，挑参考时才看得到 */
export function withAvoid(results: ProductionResult[], avoid: Map<string, 'less' | 'stop'>): ProductionResult[] {
  const left = new Map(avoid)
  const out = results.map((item) => {
    const level = item.dim === 'reference' ? avoid.get(item.key) : undefined
    if (level) left.delete(item.key)
    return level ? { ...item, avoid: level } : item
  })
  for (const [key, level] of left) out.push({ dim: 'reference', key, label: key, posted: 0, spend: 0, revenue: 0, orders: 0, roi: 0, verdict: 'early', avoid: level })
  return out
}

/** 同一款同一个毛病出现这么多次，下一条就写成要求 */
export const REPEAT = 2
const DEMAND: Record<RejectReason, string> = {
  pieces: '件数必须和商品图一样，从头到尾不多不少，身上不戴别的首饰',
  design: '款式从头到尾和商品图一样，不变形、不断开、不多长东西',
  size: '首饰按真实大小画，宁可小一点，前后一样大',
  face: '全片是同一个人、同一张脸、同样的指甲',
  background: '背景和光线全片不变',
  hands: '手不挡住首饰，不突然出现第二只手',
  material: '材质照商品图：没有钻的不加钻，有钻的不能画成光面，颜色不变',
  other: '照商品图做，前后一致',
}
export function repeatedRejects(rejections: Rejection[]) {
  const counts = new Map<string, { productId: string; reason: RejectReason; count: number }>()
  for (const item of rejections) {
    if (!item.productId) continue
    for (const reason of item.reasons) {
      if (reason === 'other') continue
      const key = `${item.productId}|${reason}`
      const row = counts.get(key) || { productId: item.productId, reason, count: 0 }
      row.count += 1
      counts.set(key, row)
    }
  }
  return [...counts.values()].filter((item) => item.count >= REPEAT).sort((a, b) => b.count - a.count)
}
/** 这一款下一条的额外要求；没有反复出现的毛病就是空的 */
export const productDemands = (rejections: Rejection[], productId: string): string[] =>
  repeatedRejects(rejections.filter((item) => item.productId === productId)).map((item) => `这款已经因为这个毛病被打回 ${item.count} 次：${DEMAND[item.reason]}`)

/** 同品类好几款都出过的毛病，也写成一句要求 */
const COMMON = 3
export function commonDemands(rejections: Rejection[]): string[] {
  const counts = new Map<RejectReason, number>()
  for (const item of rejections) for (const reason of item.reasons) if (reason !== 'other') counts.set(reason, (counts.get(reason) || 0) + 1)
  return [...counts].filter(([, count]) => count >= COMMON).sort((a, b) => b[1] - a[1]).map(([reason, count]) => `同品类因为这个毛病被打回 ${count} 次：${DEMAND[reason]}`)
}

/** 说到某一款长什么样的，不能拿去要求别的款（「真货是五颗光面银珠」） */
const ABOUT_ONE_STYLE = new Set<RejectReason>(['design', 'material', 'size'])
export const aboutOneStyle = (note?: string) => Boolean(note?.trim()) && rejectReasons(note).some((item) => ABOUT_ONE_STYLE.has(item))

/* ------------------------------------------------------------------ 给界面看 */

const SHOW = 6
export function learningView(input: { recipes: OwnRecipe[]; results: ProductionResult[]; rejections: Rejection[]; unsure: number; nameOf: (productId: string) => string | undefined; now: number }): AiManagerOwnLearning {
  const kinds = VIRAL_KINDS.flatMap((kind) => {
    const list = input.recipes.filter((item) => item.kind === kind && item.sure && (item.postedAt || 0) > input.now - LEARN_DAYS * DAY)
    if (!list.length) return []
    const mine = input.results.filter((item) => item.kind === kind)
    return [{
      kind,
      posted: list.length,
      measured: list.filter((item) => (item.spend || 0) > 0).length,
      orders: list.reduce((sum, item) => sum + (item.orders || 0), 0),
      good: mine.filter((item) => item.verdict === 'good').slice(0, SHOW),
      bad: mine.filter((item) => item.verdict === 'bad').sort((a, b) => b.spend - a.spend).slice(0, SHOW),
    }]
  })
  const counts = new Map<RejectReason, number>()
  for (const item of input.rejections) for (const reason of item.reasons) counts.set(reason, (counts.get(reason) || 0) + 1)
  return {
    kinds,
    rejects: [...counts].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    repeated: repeatedRejects(input.rejections).slice(0, 5).map((item) => ({ ...item, name: input.nameOf(item.productId) || '' })).filter((item) => item.name),
    stopped: input.results.filter((item) => item.avoid === 'stop').length,
    unsure: input.unsure,
  }
}
