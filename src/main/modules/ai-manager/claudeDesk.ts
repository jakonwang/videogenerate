/**
 * Claude 值班：用户自己的 Claude 每天看一遍店，软件只负责交接文件（默认关）。
 *   软件写  claude-desk/today.json + clips/*.jpg（只读数据，不带达人私信、账号和密钥）
 *   Claude 写 claude-desk/orders.json
 * Claude 只能收紧、不能放宽：让店长先别自动做、让成片先别自动发；
 * 或者从 menu 里挑爆款派出片，照样受每天上限、每月上限和「等你批准」管。
 */
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { aiManagerDayKey, type AiManagerHighlightTag, type AiManagerState } from '../../../shared/aiManager'
import { getAppPaths } from '../../lib/paths'
import { writeJsonFile } from '../../lib/storeJson'
import { createJsonStore, reviewStore } from '../content-hub/stores'
import type { ReviewItem } from '../content-hub/types'
import type { ManagerCandidate } from './candidates'
import { clipCheckGap, dailyCheckGap } from './clipChecks'

export const CLAUDE_MAKE_PER_DAY = 2
const CLIPS = 8
const PACK_EVERY = 3_600_000
const BRIEF_FRESH = 2 * 3_600_000
const NO_REPEAT = 3 * 86_400_000
const HOLD_MS = 48 * 3_600_000
const MAX_TRIES = 3
const FFMPEG_MS = 120_000
const MAX_ORDERS_BYTES = 200_000
const TAGS: AiManagerHighlightTag[] = ['loss', 'winner', 'content', 'publish', 'info']

export type ClaudeMenuItem = { ref: string; productId: string; productName: string; creativeId: string; creativeName: string; orders: number; cost: number; revenue: number; roi: number }
type ClaudeAdvice = { verdict: 'do' | 'hold'; why: string }
export type ClaudeOrders = {
  day: string
  at: number
  summary: string
  highlights: Array<{ tag: AiManagerHighlightTag; text: string }>
  make: Array<{ item: ClaudeMenuItem; why: string }>
  advice: Record<string, ClaudeAdvice>
  /** 按成片编号；stamp 是看的那个文件 */
  clips: Record<string, { ok: boolean; look?: true; why: string; stamp: string; path: string }>
  /** 编号对不上、没写原因的条数 */
  dropped: number
}
type Db = { schemaVersion: 1; packAt: number; packDay: string; menu: ClaudeMenuItem[]; keys: Record<string, string>; clipRefs: Record<string, { ref: string; stamp: string; path: string }>; ordersStamp: number; orders: ClaudeOrders | null; applied: boolean; tries: number; holds: Record<string, { why: string; until: number }>; error?: string }
const store = createJsonStore<Db>('ai-manager-claude.json', () => ({ schemaVersion: 1, packAt: 0, packDay: '', menu: [], keys: {}, clipRefs: {}, ordersStamp: 0, orders: null, applied: true, tries: 0, holds: {} }))

export const claudeDeskDir = () => join(getAppPaths().dataDir, 'claude-desk')
const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
/** 编号里带店铺、会话 id，不给 Claude 看：换成短编号，对照表留在软件里 */
const shortKey = (key: string) => `k${createHash('sha1').update(key).digest('hex').slice(0, 8)}`
/** 标题、文案里可能带 @账号 */
const scrub = <T>(value: T): T => JSON.parse(JSON.stringify(value).replace(/@[\p{L}\p{N}_.-]+/gu, '@某账号'))
const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])

/** 派活单只认数据包里给过的编号，别的一律丢掉 */
export function parseClaudeOrders(raw: any, known: Pick<Db, 'packDay' | 'menu' | 'keys' | 'clipRefs'>, now: number): ClaudeOrders {
  const day = aiManagerDayKey(now)
  if (!raw || typeof raw !== 'object') throw new Error('派活单不是有效内容')
  if (raw.day !== day || known.packDay !== day) throw new Error(`派活单是 ${text(raw.day, 10) || '没写日期'} 的，不是今天的`)
  const summary = text(raw.summary, 400)
  if (!summary) throw new Error('派活单没写今天的总结')
  const menu = new Map(known.menu.map((item) => [item.ref, item]))
  const make: ClaudeOrders['make'] = []
  for (const row of list(raw.make)) {
    const item = menu.get(String(row?.ref))
    const why = text(row?.why, 200)
    if (item && why && make.length < CLAUDE_MAKE_PER_DAY && !make.some((entry) => entry.item.productId === item.productId)) make.push({ item, why })
  }
  let dropped = list(raw.make).length - make.length
  const advice: ClaudeOrders['advice'] = {}
  for (const row of list(raw.advice)) {
    const why = text(row?.why, 200)
    const key = known.keys[String(row?.key)]
    if (key && why && (row.verdict === 'do' || row.verdict === 'hold')) advice[key] = { verdict: row.verdict, why }
    else dropped += 1
  }
  const clips: ClaudeOrders['clips'] = {}
  for (const row of list(raw.clips)) {
    const why = text(row?.why, 200)
    const clip = known.clipRefs[String(row?.ref)]
    if (!clip || !why || !['ok', 'bad', 'look', 'daily'].includes(row.verdict)) { dropped += 1; continue }
    // 说没问题，要逐项看过才算
    const gap = row.verdict === 'ok' ? clipCheckGap(row) : ''
    // 建议只当日常发：逐项看过才算，最后由你点
    if (row.verdict === 'daily') {
      const missing = dailyCheckGap(row)
      clips[clip.ref] = { ok: false, look: true, why: text(missing ? `还没核对：${missing}。${why}` : `不能带货，建议「只当日常发」：${why}`, 200), stamp: clip.stamp, path: clip.path }
      continue
    }
    const look = row.verdict === 'look' || Boolean(gap)
    clips[clip.ref] = { ok: row.verdict === 'ok' && !gap, ...(look ? { look: true as const } : {}), why: gap ? text(`还没核对：${gap}。${why}`, 200) : why, stamp: clip.stamp, path: clip.path }
  }
  const highlights = list(raw.highlights).map((row) => ({ tag: TAGS.includes(row?.tag) ? row.tag : 'info', text: text(row?.text, 160) })).filter((row) => row.text).slice(0, 3)
  return { day, at: now, summary, highlights, make, advice, clips, dropped }
}

/** 照哪条投放素材做的（没有就空） */
export const creativeOfKey = (key?: string) => (/^autopilot:(?:replenish|scale_winner|more_content):(\d{8,25})$/.exec(key || '')?.[1] || '')

/** 同一件事隔天编号会变：素材按哪条爆款认，投放按计划认（候选里带着），达人的去掉末尾日期 */
export const topicOf = (item: { key: string; topic?: string }) => item.topic || (creativeOfKey(item.key) ? `creative:${creativeOfKey(item.key)}` : item.key.replace(/:\d{4}-\d{2}-\d{2}$/, ''))
/** 复刻的标题里可能有原视频作者名：只说给哪款做 */
const titleOf = (item: { tool: string; title: string }) => (item.tool === 'clone_video' ? `照同品类爆款给「${/给「([^」]*)」/.exec(item.title)?.[1] || '这款'}」复刻一条` : item.title)

/** 今天派的出片活：3 天内照同一条爆款做过的、今天做失败的、你拒绝过的不再做 */
export function claudeCandidates(orders: ClaudeOrders | null, actions: Array<{ key?: string; at: number; by: string; status: string }>, now: number, skippedKeys: string[] = []): Array<Omit<ManagerCandidate, 'id'>> {
  if (!orders) return []
  const recent = new Set([...skippedKeys, ...actions.filter((item) => item.by !== 'blocked' && item.at > now - NO_REPEAT && (item.status !== 'failed' || aiManagerDayKey(item.at) === orders.day)).map((item) => item.key || '')].map(creativeOfKey).filter(Boolean))
  return orders.make.filter(({ item }) => !recent.has(item.creativeId)).map(({ item, why }) => ({
    key: `autopilot:scale_winner:${item.creativeId}`,
    tool: 'variants' as const,
    area: 'content' as const,
    title: `照「${item.creativeName}」给「${item.productName}」出一条`,
    reason: `Claude 派的：${why}`,
    guard: `只能照正在出单的爆款做；一天最多派 ${CLAUDE_MAKE_PER_DAY} 条；照样受每天和每月上限管`,
    undoable: false,
    priority: 1,
    fromClaude: true,
    payload: { type: 'autopilot' as const, proposal: { id: `claude:${item.ref}`, kind: 'scale_winner' as const, productId: item.productId, productName: item.productName, creativeId: item.creativeId, title: `照「${item.creativeName}」出一条`, reason: why, action: { type: 'plan' as const, source: 'creative' as const }, status: 'pending' as const } },
    evidence: { metrics: [{ label: '近 14 天', value: `${item.orders} 单` }, { label: 'ROI', value: item.roi.toFixed(2), tone: 'good' as const }], confidence: 3 as const, cost: '整条约 14 张图、7 条视频' },
    product: { kind: 'local' as const, id: item.productId, name: item.productName },
  }))
}

type Deps = {
  now: () => number
  /** losing：在亏钱的 TikTok 商品，不照它做 */
  menu: (now: number, losing: Set<string>) => Promise<ClaudeMenuItem[]>
  creatives: (ids: string[]) => Promise<Array<{ creativeId: string; spend: number; revenue: number; orders: number }>>
  clips: () => Promise<ReviewItem[]>
  productImage: (productId: string) => Promise<string | undefined>
  /** 拼图 + 几张大图（看花纹用），返回片长（秒） */
  sheet: (video: string, out: string, closeups: string[]) => Promise<number>
  /** 商品图垫白底，透明底直接看会有杂点 */
  whiten: (image: string, out: string) => Promise<void>
  isSent: (ref: string) => Promise<boolean>
}
const defaultDeps: Deps = {
  now: () => Date.now(),
  menu: async (now, losing) => {
    const [{ productCodesService }, { gmvMaxRepo }, { isViralProduct }] = await Promise.all([import('../product-codes/service'), import('../tiktok-gmv-max/sqlite'), import('./viralWork')])
    const out: ClaudeMenuItem[] = []
    const { dailyProduction } = await import('./dailyProduction')
    const [badOf, waiting] = await Promise.all([dailyProduction.badReferences(now), dailyProduction.waiting(now)])
    const from = aiManagerDayKey(now - 13 * 86_400_000)
    for (const product of (await productCodesService.linkedProducts()).filter((item) => item.tiktokProductIds?.length && !item.tiktokProductIds.every((id) => losing.has(id))).slice(0, 30)) {
      if (waiting.has(product.id) || !(await isViralProduct(product.id))) continue
      const bad = badOf(product.id)
      const sums = new Map<string, { name: string; cost: number; revenue: number; orders: number }>()
      for (const row of gmvMaxRepo.listCreativeDailyForProducts(product.tiktokProductIds!, from, aiManagerDayKey(now))) {
        if (!/^\d{8,25}$/.test(row.creativeId) || bad.has(row.creativeId)) continue
        const sum = sums.get(row.creativeId) || { name: row.creativeName || row.creativeId, cost: 0, revenue: 0, orders: 0 }
        sum.cost += Number(row.cost) || 0; sum.revenue += Number(row.grossRevenue) || 0; sum.orders += Number(row.orders) || 0
        sums.set(row.creativeId, sum)
      }
      const best = [...sums].filter(([, sum]) => sum.orders >= 3 && sum.cost > 0 && sum.revenue / sum.cost >= 2).sort((a, b) => b[1].orders - a[1].orders).slice(0, 3)
      for (const [creativeId, sum] of best) out.push({ ref: `m${out.length + 1}`, productId: product.id, productName: product.name, creativeId, creativeName: text(sum.name, 60), orders: sum.orders, cost: Math.round(sum.cost), revenue: Math.round(sum.revenue), roi: Number((sum.revenue / sum.cost).toFixed(2)) })
    }
    return out
  },
  creatives: async (ids) => (await import('../tiktok-gmv-max/sqlite')).gmvMaxRepo.creativeTotalsByIds(ids),
  clips: async () => (await (await import('../content-hub/reviewInbox')).reviewInbox.list({ decision: 'pending' })).filter((item) => /\.(mp4|mov)$/i.test(item.mediaPath || '') && existsSync(item.mediaPath!)),
  productImage: async (productId) => {
    const { productsRepo } = await import('../products/repo')
    return (await productsRepo.list()).find((item) => item.id === productId)?.coverImagePath
  },
  // 从头到尾均匀取 10 或 15 张拼成一张大图：Claude 只读图，不用碰视频
  sheet: async (video, out, closeups) => {
    const [{ runFfmpeg }, { probeMedia }] = await Promise.all([import('../ffmpeg/runner'), import('../ffmpeg/probe')])
    const seconds = (await probeMedia(video)).durationSec
    const count = seconds > 7 ? 15 : 10
    await runFfmpeg({ args: ['-y', '-i', video, '-vf', `fps=${(count / Math.max(1, seconds)).toFixed(4)},scale=380:-2,tile=5x${count / 5}`, '-frames:v', '1', '-q:v', '3', out], signal: AbortSignal.timeout(FFMPEG_MS) })
    await Promise.all(closeups.map((file, index) => runFfmpeg({ args: ['-y', '-ss', (seconds * (index + 1) / (closeups.length + 1)).toFixed(2), '-i', video, '-vf', 'scale=1080:-2', '-frames:v', '1', '-q:v', '2', file], signal: AbortSignal.timeout(FFMPEG_MS) })))
    return seconds
  },
  whiten: async (image, out) => (await import('../ffmpeg/runner')).runFfmpeg({ args: ['-y', '-i', image, '-filter_complex', 'color=white:s=800x800[bg];[0:v]scale=800:800:force_original_aspect_ratio=decrease[p];[bg][p]overlay=(W-w)/2:(H-h)/2:shortest=1', '-frames:v', '1', '-q:v', '3', out], signal: AbortSignal.timeout(FFMPEG_MS) }),
  isSent: async (ref) => (await import('./autoPublish')).autoPublish.isSent(ref),
}
let deps = defaultDeps
export function setClaudeDeskTestDependencies(next: Partial<Deps>) { deps = { ...defaultDeps, ...next } }

/** 给 Claude 看的：达人只给人数和数字，名字、私信都不写进去 */
export function packState(state: AiManagerState) {
  const { stats, insights } = state
  return {
    mode: state.settings.mode, goals: state.settings.goals, permissions: state.settings.permissions, limits: state.settings.limits,
    month: { gmv: Math.round(stats.adGmv), cost: Math.round(stats.adCost), roi: Number(stats.roi.toFixed(2)), currency: stats.currency, elapsed: Number(stats.monthElapsed.toFixed(2)), dataThrough: stats.dataThrough, adIssue: stats.adIssue, recent: stats.recent, plan: stats.plan, tasks: stats.tasksThisMonth },
    health: insights?.health, pipeline: insights?.pipeline, ownVideos: insights?.ownVideos,
    creatorShops: state.creators ? state.creators.shops.map(({ shopName, day, gmv, prevGmv, orders, monthSellers, pendingSamples, needLook, overdue, repliesWaiting, sync }) => ({ shopName, day, gmv, prevGmv, orders, monthSellers, pendingSamples, needLook, overdue, repliesWaiting, sync: sync.state, syncedAt: sync.at ? new Date(sync.at).toLocaleString('sv-SE') : undefined, dayComplete: Boolean(sync.at && sync.at > new Date(`${day}T00:00:00`).getTime() + 36 * 3_600_000) })) : '没读到达人数据',
    products: (insights?.products || []).slice(0, 40).map(({ trend: _trend, imageUrl: _image, ...rest }) => rest),
    // 图片链接带临时令牌，不写进去
    creatives: (insights?.creatives || []).slice(0, 20).map(({ imageUrl: _image, ...rest }) => rest),
    lessons: state.lessons, alerts: state.alerts.map(({ kind, title, detail, level }) => ({ title, detail: kind === 'action_failed' ? undefined : detail, level })),
    // 复刻爆款的原因里写着原视频作者，不给
    pending: state.pending.filter((item) => item.status === 'pending' && item.tool !== 'reminder').map((item) => ({ key: shortKey(item.key), creativeId: creativeOfKey(item.key) || undefined, tool: item.tool, product: item.productName, title: titleOf(item), reason: item.tool === 'clone_video' ? '同品类有爆款可以照着拍' : item.reason, change: item.change, metrics: item.evidence?.metrics?.length ? item.evidence.metrics : undefined, impact: item.evidence?.impact, people: item.people?.length || item.chats?.length || undefined, expires: new Date(item.expiresAt).toLocaleString('sv-SE') })),
    reminders: state.pending.filter((item) => item.tool === 'reminder').map((item) => ({ title: item.title, reason: item.reason })),
    production: state.settings.production.enabled && state.production ? { target: state.production.target, started: state.production.started, done: state.production.done, stoppedBecause: state.production.hold?.reason } : undefined,
    // 每天出片一天几十条，上面合成一句了
    recentActions: state.actions.filter((item) => !item.key?.startsWith('production:')).slice(0, 30).map((item) => ({ at: new Date(item.at).toLocaleString('sv-SE'), tool: item.tool, title: titleOf(item), by: item.by, status: item.status, outcome: item.outcome })),
  }
}

const ordersPath = () => join(claudeDeskDir(), 'orders.json')

export const claudeDesk = {
  /** 今天的派活单（关了就当没有）。「先别做」管 48 小时，除非后来明确写了可以做 */
  async today(enabled: boolean, now = deps.now()): Promise<ClaudeOrders | null> {
    if (!enabled) return null
    const { orders, holds } = await store.read()
    const live = Object.fromEntries(Object.entries(holds).filter(([, hold]) => hold.until > now).map(([key, hold]) => [key, { verdict: 'hold' as const, why: hold.why }]))
    if (orders?.day === aiManagerDayKey(now)) return { ...orders, advice: { ...live, ...orders.advice } }
    return Object.keys(live).length ? { day: aiManagerDayKey(now), at: 0, summary: '', highlights: [], make: [], advice: live, clips: {}, dropped: 0 } : null
  },
  /** 上午写的总结，过了两小时再看店就用店长自己写的 */
  freshBrief(orders: ClaudeOrders | null, now: number) {
    return orders?.summary && now - orders.at < BRIEF_FRESH ? { summary: orders.summary, highlights: orders.highlights, by: 'claude' as const } : null
  },

  /** 每小时更新一次数据包 */
  async writePack(state: AiManagerState, now = deps.now()) {
    const day = aiManagerDayKey(now)
    const db = await store.read()
    const sameDay = db.packDay === day
    // 店长正在看的时候待批准还没排好，等它看完
    if (state.running || (sameDay && now - db.packAt < PACK_EVERY)) return false
    const dir = claudeDeskDir()
    const sheets = join(dir, 'clips')
    await mkdir(sheets, { recursive: true })
    // 菜单要读素材日报，一天只算一次
    const losing = new Set((state.insights?.products || []).filter((item) => item.quadrant === 'fix' || item.quadrant === 'stop').map((item) => item.productId))
    const menu = sameDay && db.menu.length ? db.menu : await deps.menu(now, losing).catch((error) => { console.warn('[claude-desk] menu', error?.message || error); return [] })
    const waiting = await deps.clips()
    const clips: Array<Record<string, unknown> & { ref: string }> = []
    const clipRefs: Db['clipRefs'] = sameDay ? { ...db.clipRefs } : {}
    const keep = new Set<string>()
    for (const item of waiting) {
      if (clips.length >= CLIPS) break
      // 重做过的片子编号不变、文件变了：按文件时间认，要重新看
      const stamp = String((await stat(item.mediaPath!).catch(() => null))?.mtimeMs || 0)
      if (item.review.claude?.stamp === stamp) continue
      const name = createHash('sha1').update(`${item.ref}|${stamp}`).digest('hex').slice(0, 12)
      const out = join(sheets, `${name}.jpg`)
      const closeups = [1, 2, 3, 4, 5, 6].map((n) => join(sheets, `${name}-${n}.jpg`))
      const product = join(sheets, `p${createHash('sha1').update(item.productId || '').digest('hex').slice(0, 11)}.jpg`)
      let seconds: number | undefined
      try { if (!existsSync(out)) seconds = await deps.sheet(item.mediaPath!, out, closeups) } catch (error) { console.warn('[claude-desk] sheet', (error as Error)?.message || error); await rm(out, { force: true }); continue }
      // 参考原片也拼一张：不给它看，背景照搬了也认不出来
      const source = item.ref.startsWith('viral:') ? join(dirname(item.mediaPath!), 'reference.mp4') : ''
      const reference = join(sheets, `${name}-0.jpg`)
      if (source && existsSync(source) && !existsSync(reference)) await deps.sheet(source, reference, []).catch(async (error) => { console.warn('[claude-desk] reference', (error as Error)?.message || error); await rm(reference, { force: true }) })
      const image = item.productId ? await deps.productImage(item.productId).catch(() => undefined) : undefined
      if (image && !existsSync(product)) await deps.whiten(image, product).catch(() => undefined)
      for (const file of [out, product, reference, ...closeups]) keep.add(basename(file))
      clipRefs[`c${name}`] = { ref: item.ref, stamp, path: item.mediaPath! }
      clips.push({ ref: `c${name}`, title: item.title, product: item.productName, line: item.line, madeAt: new Date(item.updatedAt).toLocaleString('sv-SE'), seconds: seconds ? Number(seconds.toFixed(1)) : undefined, frames: out, closeups: closeups.filter((file) => existsSync(file)), reference: existsSync(reference) ? reference : undefined, productImage: existsSync(product) ? product : undefined })
    }
    // 当天的图留着：Claude 可能正照着上一份看
    if (!sameDay) for (const name of await readdir(sheets)) if (/^[0-9a-fp][0-9a-f]{11}(-\d)?\.jpg$/.test(name) && !keep.has(name)) await rm(join(sheets, name), { force: true })
    const body = packState(state)
    const totals = new Map((await deps.creatives(body.pending.flatMap((item) => item.creativeId || [])).catch(() => [])).map((row) => [row.creativeId, row]))
    const pending = body.pending.map((item) => {
      const total = totals.get(item.creativeId || '')
      return total ? { ...item, creativeTotal: { orders: total.orders, cost: Math.round(total.spend), revenue: Math.round(total.revenue), roi: total.spend > 0 ? Number((total.revenue / total.spend).toFixed(2)) : null } } : item
    })
    const pack = { day, generatedAt: new Date(now).toLocaleString('sv-SE'), makeLeft: Math.max(0, CLAUDE_MAKE_PER_DAY - (db.orders?.day === day ? db.orders.make.length : 0)), lastOrdersError: db.error, ...body, pending, menu: menu.map((item) => ({ ...item, waitingReview: waiting.filter((clip) => clip.productId === item.productId).length })) }
    await writeJsonFile(join(dir, 'today.json'), { ...scrub(pack), clips: clips.map((clip) => ({ ...clip, title: scrub(clip.title) })) })
    const keys = { ...(sameDay ? db.keys : {}), ...Object.fromEntries(state.pending.map((item) => [shortKey(item.key), topicOf(item)])) }
    await store.mutate((saved) => { Object.assign(saved, { packAt: now, packDay: day, menu, keys, clipRefs }) })
    return true
  },

  /** 有新的派活单就收进来，给成片记上意见 */
  async takeOrders(now = deps.now()) {
    const info = await stat(ordersPath()).catch(() => null)
    const db = await store.read()
    if (!info || info.mtimeMs === db.ordersStamp) return false
    let orders: ClaudeOrders
    const reject = async (error: unknown) => {
      await store.mutate((saved) => { saved.ordersStamp = info.mtimeMs; saved.error = text((error as Error)?.message || error, 200) })
      console.warn('[claude-desk] orders', (error as Error)?.message || error)
      return false
    }
    if (info.size > MAX_ORDERS_BYTES) return reject('派活单太长了')
    // 读不了（被占用）就抛出去，下一轮再收；内容不对才算作废
    const raw = await readFile(ordersPath(), 'utf8')
    // 还在写：下一轮再收
    if ((await stat(ordersPath())).mtimeMs !== info.mtimeMs) return false
    try { orders = parseClaudeOrders(JSON.parse(raw.replace(/^\uFEFF/, '')), db, now) } catch (error) { return reject(error) }
    // 同一天的第二份：派过的照旧，新的只补到每天的条数
    if (db.orders?.day === orders.day) {
      const before = db.orders.make
      const same = (a: ClaudeMenuItem, b: ClaudeMenuItem) => a.creativeId === b.creativeId || a.productId === b.productId
      const all = [...before, ...orders.make.filter((row) => !before.some((old) => same(old.item, row.item)))]
      orders.make = all.slice(0, CLAUDE_MAKE_PER_DAY)
      orders.dropped += all.length - orders.make.length
    }
    // 看完之后又重做过的：意见说的是旧画面，不算
    for (const [ref, note] of Object.entries(orders.clips)) {
      if (String((await stat(note.path).catch(() => null))?.mtimeMs || 0) === note.stamp) continue
      delete orders.clips[ref]
      orders.dropped += 1
    }
    const sent = new Set<string>()
    for (const ref of Object.keys(orders.clips)) if (await deps.isSent(ref)) sent.add(ref)
    await reviewStore.mutate((reviews) => {
      for (const [ref, { path: _path, ...note }] of Object.entries(orders.clips)) {
        const record = reviews.records[ref]
        // 店长自动通过、还没发出去的，Claude 说不行就退回来等你看；你自己点过的不动
        const byAuto = record?.decision === 'approved' && record.by === 'auto' && !sent.has(ref)
        if (!record || (record.decision !== 'pending' && !byAuto)) continue
        record.claude = { ...note, at: now }
        if (byAuto && !note.ok) { record.decision = 'pending'; record.decidedAt = undefined; record.by = undefined }
      }
    })
    await store.mutate((saved) => {
      for (const [key, note] of Object.entries(orders.advice)) {
        if (note.verdict === 'hold') saved.holds[key] = { why: note.why, until: now + HOLD_MS }
        else delete saved.holds[key]
      }
      for (const [key, hold] of Object.entries(saved.holds)) if (hold.until <= now) delete saved.holds[key]
      Object.assign(saved, { orders, ordersStamp: info.mtimeMs, applied: false, tries: 0, error: orders.dropped ? `上一份有 ${orders.dropped} 条没收：编号对不上、没写原因、片子又重做过，或超过每天条数` : undefined })
    })
    return true
  },

  /** 收了单还没照着看过店（看店失败的最多再试 3 次） */
  async needsRun(now = deps.now()) {
    const db = await store.read()
    if (db.applied || db.orders?.day !== aiManagerDayKey(now) || db.tries >= MAX_TRIES) return false
    await store.mutate((saved) => { saved.tries += 1 })
    return true
  },
  async markApplied(orders: ClaudeOrders | null) {
    if (orders) await store.mutate((saved) => { if (saved.orders?.at === orders.at) saved.applied = true })
  },
}
