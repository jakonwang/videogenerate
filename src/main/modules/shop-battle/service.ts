import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { net } from 'electron'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'
import { callVision } from '../mix-pool/tagger'
import { sourcingVisionTarget } from '../sourcing-pick/ai'
import { saveThumbnail } from '../sourcing-pick/images'
import { sourcingPickService } from '../sourcing-pick/service'
import { cnyRate, ensureCnyRates } from '../money/rates'
import { parseLooseJson } from '../../../shared/looseJson'
import { FALLBACK_CNY_RATES, regionCurrency } from '../../../shared/displayCurrency'
import { emptySourcingTags, SOURCING_TAG_GROUPS, type SourcingTags } from '../../../shared/sourcingPick'
import {
  buildDirectionPrompt,
  clampRatio,
  DIRECTION_MAX_SAMPLES,
  DIRECTION_SOURCES,
  DIRECTION_SYSTEM,
  directionCostCap,
  normalizeDirections,
  type BattleDirectionDraft,
} from '../../../shared/shopBattleDirection'
import {
  buildComparePrompt,
  buildContentPrompt,
  buildHistoryPrompt,
  buildProductsPrompt,
  buildSummaryPrompt,
  channelsFromCaptures,
  dashboardFromCaptures,
  channelsText,
  capturesToText,
  dailyFromCaptures,
  historyDataText,
  historyFromCaptures,
  normalizeChapter,
  peakDaysFromCaptures,
  productBriefs,
  productsFromCaptures,
  yearsFromHistory,
  COMPARE_SYSTEM,
  factsFromCaptures,
  isRunActive,
  missingSections,
  normalizeCompare,
  normalizeShopReport,
  parseShopInput,
  sellerIdFromUrl,
  sectionLabel,
  SHOP_BATTLE_MAX_SHOPS,
  SHOP_BATTLE_REGIONS,
  SHOP_REPORT_SYSTEM,
  type BattleCapture,
  type BattleRun,
  type BattleSectionGroup,
  type BattleShop,
  type BattleShopCandidate,
  type FastmossStatus,
} from '../../../shared/shopBattle'
import {
  captureFastmossShop,
  checkFastmossLogin,
  FastmossLoginError,
  fastmossStatus,
  FastmossVerifyError,
  openFastmoss,
  searchFastmossShops,
} from './fastmoss'
import { pausable, resumeWhenBack } from '../../lib/teamGate'

const root = () => join(getAppPaths().dataDir, 'shop-battle')
const runsFile = () => join(root(), 'runs.json')
const capturesFile = (runId: string, sellerId: string) => join(root(), 'captures', runId, `${sellerId}.json`)
/** 已经写好的章节先存这里：某一章失败后点「继续」，只重写没写出来的那几章 */
const chaptersFile = (runId: string, sellerId: string) => join(root(), 'captures', runId, `${sellerId}.chapters.json`)
/** 定方向时下载的竞店商品图（参考爆款图），删记录时跟着删 */
const samplesDir = (runId: string) => join(root(), 'captures', runId, 'samples')
/** 存文件时会留一份 .bak，读不到正本会去读它；所以删的时候要连 .bak 一起删，不然旧内容会被读回来 */
const removeJson = async (path: string) => {
  for (const file of [path, `${path}.bak`, `${path}.tmp`]) await rm(file, { force: true }).catch(() => undefined)
}

/** TikTok 分享短链接：跟着跳转走，直到地址里出现店铺 ID（最后一跳通常是唤起 App 的地址） */
async function resolveShareLink(url: string): Promise<string> {
  let current = url
  for (let hop = 0; hop < 5; hop += 1) {
    const found = sellerIdFromUrl(current)
    if (found) return found
    if (!/^https:\/\/([a-z0-9-]+\.)*(tiktok\.com|tiktokshop\.com)\//i.test(current)) break
    const res = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36' } })
    const next = res.headers.get('location')
    if (!next) break
    current = next.startsWith('/') ? new URL(next, current).toString() : next
  }
  return sellerIdFromUrl(current)
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
/** 两家店之间歇一会儿，别连着刷页面 */
const BETWEEN_SHOPS_MS = 4000
const AI_TIMEOUT_MS = 300_000

const debug = (...args: unknown[]) => { if (process.env.KLIPMILL_FASTMOSS_DEBUG) console.log('[shop-battle]', ...args) }
/** AI 这一步写出来的东西没法用（空的，或不是完整的 JSON） */
class AiOutputError extends Error {}
/** 最近一次 AI 写坏的原文留一份（只留最新一次），出问题时能看到它到底写了什么 */
const badOutputFile = () => join(root(), 'ai-last-bad-output.txt')
async function keepBadOutput(label: string, raw: string) {
  try {
    await mkdir(root(), { recursive: true })
    await writeFile(badOutputFile(), `${new Date().toISOString()} ${label}\n长度 ${raw.length}\n\n${raw.slice(0, 200_000)}`, 'utf-8')
  } catch {
    // 留不下来不影响主流程
  }
}
type BattleChapter = ReturnType<typeof normalizeChapter>
type ChapterDraft = Partial<Record<BattleSectionGroup, BattleChapter>>
const CHAPTER_ORDER: BattleSectionGroup[] = ['history', 'products', 'content']

/** AI 服务偶尔连不上或一时忙不过来：等一会儿再试，每次多等一点 */
const AI_RETRY_WAITS_MS = [4000, 12_000, 30_000]
const NETWORK_ERROR = /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|other side closed|network error|terminated/i
const BUSY_ERROR = /HTTP (408|429|500|502|503|504)\b/
const isBadOutput = (error: unknown) => error instanceof AiOutputError

/**
 * 带重试地调一次 AI。网络不通、服务端临时出错最多再试 3 次；超时、写出来的内容不能用只再试 1 次（每次都要等很久、都要花点数）。
 * 余额不足、没权限这类错误不重试，直接报出来。
 */
async function retryAi<T>(task: () => Promise<T>, cancelled: () => boolean): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task()
    } catch (error) {
      const text = errorText(error)
      const wait = AI_RETRY_WAITS_MS[attempt]
      const slowOrBad = isBadOutput(error) || /请求超时/.test(text)
      const retryable = slowOrBad ? attempt < 1 : NETWORK_ERROR.test(text) || BUSY_ERROR.test(text)
      if (cancelled() || wait === undefined || !retryable) throw error
      await sleep(wait)
    }
  }
}

/** 给用户看的失败原因：网络类的英文报错换成人话 */
function friendlyError(error: unknown): string {
  const text = errorText(error)
  if (NETWORK_ERROR.test(text)) return '连不上 AI 服务，自动重试了几次还是不行。请检查网络后点「继续」'
  return text
}

export type BattleStartInput = { region: string; shops: Array<{ sellerId: string; name: string; avatar?: string }> }

class ShopBattleService {
  private runs: BattleRun[] = []
  private loaded: Promise<void> | null = null
  private active = new Map<string, { cancel: boolean }>()

  private ensureLoaded() {
    this.loaded ??= (async () => {
      this.runs = await readJsonFile<BattleRun[]>(runsFile(), [])
      let changed = false
      for (const run of this.runs) {
        if (!isRunActive(run)) continue
        run.status = 'interrupted'
        run.stageText = '软件关闭时没跑完，点「继续」接着分析'
        for (const shop of run.shops) if (shop.status === 'capturing' || shop.status === 'writing') shop.status = 'pending'
        changed = true
      }
      // 加渠道占比、看板之前写好的报告：用存下来的数据补上
      for (const run of this.runs) {
        for (const shop of run.shops) {
          if ((shop.channels && shop.dashboard) || !shop.report) continue
          const saved = await readJsonFile<BattleCapture[]>(capturesFile(run.id, shop.sellerId), [])
          shop.channels = channelsFromCaptures(saved)
          shop.dashboard = dashboardFromCaptures(saved)
          changed = true
        }
      }
      if (changed) await this.save()
    })()
    return this.loaded
  }

  private save() {
    return writeJsonFile(runsFile(), this.runs)
  }

  private find(runId: string) {
    const run = this.runs.find((item) => item.id === runId)
    if (!run) throw new Error('分析记录不存在')
    return run
  }

  private async touch(run: BattleRun, patch: Partial<BattleRun> = {}) {
    Object.assign(run, patch, { updatedAt: Date.now() })
    await this.save()
  }

  // ===== FastMoss 登录 =====

  status(): FastmossStatus {
    return fastmossStatus()
  }

  checkLogin() {
    return checkFastmossLogin()
  }

  openLogin() {
    return openFastmoss('/zh/dashboard', { closeOnLogin: true })
  }

  /** 遇到安全验证时，打开这家店的页面让用户自己过验证 */
  openShopPage(sellerId: string) {
    return openFastmoss(`/zh/shop-marketing/detail/${encodeURIComponent(String(sellerId).replace(/\D/g, ''))}`)
  }

  // ===== 找店铺 =====

  async searchShops(input: { text: string; region: string }): Promise<BattleShopCandidate[]> {
    const region = SHOP_BATTLE_REGIONS.some((item) => item.value === input.region) ? input.region : 'VN'
    const parsed = parseShopInput(input.text)
    if (parsed.shareUrl) {
      const sellerId = await resolveShareLink(parsed.shareUrl).catch(() => '')
      if (!sellerId) throw new Error('这个链接里没找到店铺。请贴 TikTok 店铺主页的分享链接（不是单个商品的），或直接写店名')
      parsed.sellerId = sellerId
    }
    if (parsed.sellerId) return [{ sellerId: parsed.sellerId, name: '', region, category: '', avatar: '', soldCount: 0, saleAmount: 0, currency: '', rating: 0 }]
    if (!parsed.words) throw new Error('请贴店铺链接（TikTok 或 FastMoss），或直接输入店名')
    return searchFastmossShops(parsed.words, region)
  }

  // ===== 分析任务 =====

  async listRuns(): Promise<BattleRun[]> {
    await this.ensureLoaded()
    return [...this.runs].sort((a, b) => b.createdAt - a.createdAt)
  }

  async getRun(runId: string): Promise<BattleRun> {
    await this.ensureLoaded()
    return this.find(runId)
  }

  async start(input: BattleStartInput): Promise<BattleRun> {
    await this.ensureLoaded()
    const seen = new Set<string>()
    const shops: BattleShop[] = (input.shops || []).flatMap((item) => {
      const sellerId = String(item.sellerId || '').replace(/\D/g, '')
      if (!sellerId || seen.has(sellerId)) return []
      seen.add(sellerId)
      return [{ sellerId, name: String(item.name || '').trim().slice(0, 80) || `店铺 ${sellerId.slice(-6)}`, region: input.region, avatar: item.avatar, status: 'pending' as const, stageText: '排队中', missing: [] }]
    }).slice(0, SHOP_BATTLE_MAX_SHOPS)
    if (!shops.length) throw new Error('请先添加要分析的店铺')
    if (this.runs.some(isRunActive)) throw new Error('已有一个分析在跑，等它跑完或先取消')
    await sourcingVisionTarget()
    const now = Date.now()
    const run: BattleRun = {
      id: randomUUID(),
      title: shops.map((shop) => shop.name).join('、').slice(0, 80),
      region: input.region,
      status: 'running',
      stageText: '准备开始',
      shops,
      createdAt: now,
      updatedAt: now,
    }
    this.runs.unshift(run)
    await this.save()
    void this.process(run)
    return run
  }

  async resume(runId: string): Promise<BattleRun> {
    await this.ensureLoaded()
    const run = this.find(runId)
    if (isRunActive(run)) return run
    if (this.runs.some(isRunActive)) throw new Error('已有一个分析在跑，等它跑完或先取消')
    for (const shop of run.shops) {
      if (shop.status !== 'done') Object.assign(shop, { status: 'pending', stageText: '排队中', error: undefined })
    }
    await this.touch(run, { status: 'running', stageText: '继续分析' })
    void this.process(run)
    return run
  }

  /** 单独重跑一家店（比如换了会员权限、想要最新数据） */
  async retryShop(runId: string, sellerId: string): Promise<BattleRun> {
    await this.ensureLoaded()
    const run = this.find(runId)
    const shop = run.shops.find((item) => item.sellerId === sellerId)
    if (!shop) throw new Error('这家店不在这次分析里')
    if (isRunActive(run) || this.runs.some(isRunActive)) throw new Error('已有一个分析在跑，等它跑完或先取消')
    // 旧报告先留着：新的写出来才替换，重跑中途失败也还能看旧的
    Object.assign(shop, { status: 'pending', stageText: '排队中', error: undefined })
    await removeJson(capturesFile(run.id, sellerId))
    await removeJson(chaptersFile(run.id, sellerId))
    await this.touch(run, { status: 'running', stageText: '重新分析', compare: undefined })
    void this.process(run)
    return run
  }

  async cancel(runId: string): Promise<boolean> {
    await this.ensureLoaded()
    const run = this.find(runId)
    const flag = this.active.get(runId)
    if (flag) flag.cancel = true
    if (isRunActive(run)) await this.touch(run, { status: 'cancelled', stageText: '已取消' })
    return true
  }

  async removeRun(runId: string): Promise<boolean> {
    await this.ensureLoaded()
    const flag = this.active.get(runId)
    if (flag) flag.cancel = true
    this.runs = this.runs.filter((item) => item.id !== runId)
    await this.save()
    await rm(join(root(), 'captures', runId), { recursive: true, force: true }).catch(() => undefined)
    return true
  }

  // ===== 定方向 → 挑货源 =====

  private directing = new Set<string>()

  /** 重新整理可做的方向（报告和对比都写好之后） */
  async makeDirections(runId: string): Promise<BattleRun> {
    await this.ensureLoaded()
    const run = this.find(runId)
    if (isRunActive(run)) throw new Error('分析还没跑完，等跑完再整理方向')
    if (this.directing.has(runId)) throw new Error('正在整理方向，稍等一下')
    this.directing.add(runId)
    try {
      await this.writeDirections(run, () => false)
    } catch (error) {
      run.directionError = friendlyError(error)
      await this.touch(run)
      throw new Error(run.directionError)
    } finally {
      this.directing.delete(runId)
    }
    return run
  }

  private async writeDirections(run: BattleRun, cancelled: () => boolean) {
    const done = run.shops.filter((shop) => shop.status === 'done' && shop.report)
    if (!done.length) throw new Error('还没有分析完成的店铺')
    const currency = done.find((shop) => shop.facts?.currency)?.facts?.currency || regionCurrency(run.region) || ''
    const region = SHOP_BATTLE_REGIONS.find((item) => item.value === run.region)?.label || run.region
    const target = await sourcingVisionTarget()
    const prompt = buildDirectionPrompt({
      region,
      currency,
      compare: run.compare,
      shops: done.map((shop) => ({ name: shop.name, currency, report: shop.report!, products: (shop.products ?? []).slice(0, 12) })),
    })
    const raw = await retryAi(async () => {
      const text = await callVision(target, DIRECTION_SYSTEM, [{ text: prompt }], AI_TIMEOUT_MS)
      try {
        return parseLooseJson(text)
      } catch {
        await keepBadOutput('directions', text)
        throw new AiOutputError('AI 返回的内容不完整，点「重新整理」重试')
      }
    }, cancelled)
    const directions = normalizeDirections(raw, { currency, productIds: done.flatMap((shop) => (shop.products ?? []).map((product) => product.id)) })
    await ensureCnyRates([currency], true).catch(() => undefined)
    const rate = cnyRate(currency) || FALLBACK_CNY_RATES[currency] || 0
    // 重新整理后方向内容变了：之前的选择作废，但已经存成的画像留着（挑货源那边还在用）
    run.direction = { directions, currency, cnyRate: rate, createdAt: Date.now(), profileIds: run.direction?.profileIds }
    run.directionError = undefined
    await this.touch(run)
  }

  /** 下载一张竞店商品图做参考爆款图（图床的公开图片，和页面上显示的是同一张） */
  private async downloadSample(runId: string, productId: string, url: string): Promise<string> {
    const file = join(samplesDir(runId), `${productId}.jpg`)
    if (existsSync(file)) return file
    if (!/^https:\/\//i.test(url)) return ''
    try {
      const response = await net.fetch(url, { signal: AbortSignal.timeout(20_000) })
      if (!response.ok) return ''
      await saveThumbnail(Buffer.from(await response.arrayBuffer()), file, 800)
      return file
    } catch {
      return ''
    }
  }

  /**
   * 选中一个方向：存成挑货源的「选品画像」（参考图、标签、进价上限），记下这次选择。
   * 进价上限由程序按目标售价、汇率、费用和毛利算。
   */
  async useDirection(runId: string, input: BattleDirectionDraft): Promise<{ run: BattleRun; profileId: string }> {
    await this.ensureLoaded()
    const run = this.find(runId)
    const plan = run.direction
    const direction = plan?.directions.find((item) => item.id === input?.directionId)
    if (!plan || !direction) throw new Error('这个方向不存在，请重新整理方向')
    const products = new Map(run.shops.flatMap((shop) => (shop.products ?? []).map((product) => [product.id, product] as const)))
    const sampleIds = [...new Set((Array.isArray(input.sampleIds) ? input.sampleIds : []).map((id) => String(id)))].filter((id) => products.has(id)).slice(0, DIRECTION_MAX_SAMPLES)
    const tags = emptySourcingTags() as SourcingTags
    for (const { key } of SOURCING_TAG_GROUPS) {
      const seen = new Set<string>()
      tags[key] = (Array.isArray(input.tags?.[key]) ? input.tags[key] : [])
        .map((tag) => ({ label: String(tag?.label || '').trim().slice(0, 24), on: tag?.on !== false }))
        .filter((tag) => tag.label && !seen.has(tag.label) && seen.add(tag.label))
        .slice(0, 12)
    }
    const priceLow = Math.max(0, Math.round(Number(input.priceLow) || 0))
    const priceHigh = Math.max(priceLow, Math.round(Number(input.priceHigh) || 0))
    const draft: BattleDirectionDraft = {
      directionId: direction.id,
      sampleIds,
      tags,
      priceLow,
      priceHigh,
      fees: clampRatio(input.fees),
      margin: clampRatio(input.margin),
      quantity: Math.max(1, Math.min(9999, Math.round(Number(input.quantity) || 5))),
      keyword: String(input.keyword || '').replace(/\s+/g, ' ').trim().slice(0, 40),
      source: DIRECTION_SOURCES.some((item) => item.value === input.source) ? input.source : '1688search',
    }
    await mkdir(samplesDir(run.id), { recursive: true })
    const images: string[] = []
    for (const id of sampleIds) {
      const path = await this.downloadSample(run.id, id, products.get(id)!.cover)
      if (path) images.push(path)
    }
    if (!images.length && !tags.elements.some((tag) => tag.on)) throw new Error('参考图没下载下来，元素标签也都关掉了：至少留一个元素标签')
    const { cap } = directionCostCap({ priceLow, cnyRate: plan.cnyRate, fees: draft.fees, margin: draft.margin })
    const profiles = await sourcingPickService.listProfiles()
    const existing = profiles.find((item) => item.id === plan.profileIds?.[direction.id])
    const profile = await sourcingPickService.saveProfile({
      id: existing?.id,
      name: `竞店 · ${direction.title}`,
      sampleImages: images,
      description: `${direction.why}（来自竞店分析：${run.title}）`.slice(0, 300),
      tags,
      maxPrice: cap > 0 ? cap : undefined,
      excludeFactories: existing?.excludeFactories ?? [],
      quantity: draft.quantity,
    })
    plan.profileIds = { ...(plan.profileIds ?? {}), [direction.id]: profile.id }
    plan.chosen = { ...draft, profileId: profile.id, savedAt: Date.now() }
    await this.touch(run)
    return { run, profileId: profile.id }
  }

  private async process(run: BattleRun) {
    const flag = pausable()
    this.active.set(run.id, flag)
    try {
      const target = await sourcingVisionTarget()
      const cancelled = () => flag.cancel
      const askOnce = async (system: string, prompt: string, label: string) => {
        const startedAt = Date.now()
        const raw = await callVision(target, system, [{ text: prompt }], AI_TIMEOUT_MS)
        debug('ai', label, 'model', target.model, 'prompt', prompt.length, 'output', raw.length, `${Math.round((Date.now() - startedAt) / 1000)}s`, 'tail', JSON.stringify(raw.slice(-50)))
        try {
          // 实测 AI 会在结尾或两章之间多写一个右括号，内容其实是完整的：能修就修，不让整章白写
          return parseLooseJson(raw)
        } catch {
          await keepBadOutput(label, raw)
          throw new AiOutputError('AI 返回的内容不完整，点「继续」重试')
        }
      }
      const ask = (system: string, prompt: string, label: string) => retryAi(() => askOnce(system, prompt, label), cancelled)
      const today = new Date().toISOString().slice(0, 10)
      let first = true
      /** 这一遍有没有写出新报告或新对比：有的话方向要按新内容重新整理 */
      let wrote = false
      for (const shop of run.shops) {
        if (flag.cancel) return
        if (shop.status === 'done' && shop.report) continue
        if (!first) await new Promise((resolve) => setTimeout(resolve, BETWEEN_SHOPS_MS))
        first = false
        try {
          let captures = await readJsonFile<BattleCapture[]>(capturesFile(run.id, shop.sellerId), [])
          if (!captures.length) {
            Object.assign(shop, { status: 'capturing', stageText: '正在打开店铺页', error: undefined })
            await this.touch(run, { stageText: `正在读 ${shop.name} 的数据` })
            const result = await captureFastmossShop(shop.sellerId, {
              cancelled: () => flag.cancel,
              onStage: (text) => {
                shop.stageText = text
                void this.touch(run)
              },
            })
            if (flag.cancel) return
            captures = result.captures
            await writeJsonFile(capturesFile(run.id, shop.sellerId), captures)
            shop.capturedAt = Date.now()
            shop.missing = [...new Set([...missingSections(captures), ...result.denied.map(sectionLabel)])]
          }
          shop.facts = factsFromCaptures(captures)
          if (shop.facts?.name) shop.name = shop.facts.name
          shop.history = historyFromCaptures(captures)
          shop.years = yearsFromHistory(shop.history)
          shop.peakDays = peakDaysFromCaptures(captures)
          shop.products = productsFromCaptures(captures)
          shop.channels = channelsFromCaptures(captures)
          shop.dashboard = dashboardFromCaptures(captures)
          Object.assign(shop, { status: 'writing', stageText: 'AI 正在写三章拆解：历史走势、选品与爆款、流量与内容' })
          await this.touch(run, { stageText: `AI 正在写 ${shop.name} 的报告`, title: run.shops.map((item) => item.name).join('、').slice(0, 80) })
          const head = { name: shop.name, region: shop.region, today, missing: shop.missing }
          const recentDays = dailyFromCaptures(captures).slice(-28).map(({ date, sold, amount }) => ({ date, sold, amount }))
          // 三章互不依赖，一起写；最后再合起来写总结。上次已经写好的章节直接用，不重写
          const draft = await readJsonFile<ChapterDraft>(chaptersFile(run.id, shop.sellerId), {})
          const chapterPrompts: Record<BattleSectionGroup, () => string> = {
            history: () => buildHistoryPrompt({ ...head, dataText: historyDataText({ facts: shop.facts, history: shop.history ?? [], years: shop.years ?? [], peakDays: shop.peakDays ?? [], recentDays }) }),
            products: () => buildProductsPrompt({ ...head, dataText: capturesToText(captures, ['goodsStats', 'productAnalysis', 'goods']), productText: productBriefs(captures, shop.products ?? [], shop.facts?.currency ?? '') }),
            content: () => buildContentPrompt({ ...head, channelText: channelsText(shop.channels ?? [], shop.facts?.currency ?? ''), dataText: capturesToText(captures, ['base', 'baseInfo', 'liveAnalysisSummary', 'videoAnalysisSummary', 'shopAuthorAnalysis', 'authorAnalysis', 'liveAnalysis', 'author', 'videoAnalysis']) }),
          }
          const todo = CHAPTER_ORDER.filter((group) => !draft[group]?.sections?.length)
          const outcomes = await Promise.allSettled(todo.map(async (group) => {
            draft[group] = await retryAi(async () => {
              const chapter = normalizeChapter(await askOnce(SHOP_REPORT_SYSTEM, chapterPrompts[group](), `${shop.name} ${group}`), group)
              if (!chapter.sections.length) throw new AiOutputError('AI 有一章没有写出内容，点「继续」重试')
              return chapter
            }, cancelled)
          }))
          if (todo.length) await writeJsonFile(chaptersFile(run.id, shop.sellerId), draft)
          if (flag.cancel) return
          const broken = outcomes.find((item): item is PromiseRejectedResult => item.status === 'rejected')
          if (broken) throw broken.reason
          const sections = CHAPTER_ORDER.flatMap((group) => draft[group]?.sections ?? [])
          const teardowns = draft.products?.teardowns ?? []
          shop.stageText = 'AI 正在写总结'
          await this.touch(run)
          const summaryRaw = await ask(SHOP_REPORT_SYSTEM, buildSummaryPrompt({ name: shop.name, region: shop.region, today, facts: shop.facts, sections, teardowns }), `${shop.name} summary`)
          if (flag.cancel) return
          shop.report = normalizeShopReport(summaryRaw, { sections, teardowns })
          await removeJson(chaptersFile(run.id, shop.sellerId))
          Object.assign(shop, { status: 'done', stageText: '已完成' })
          wrote = true
          await this.touch(run)
        } catch (error) {
          if (flag.cancel) return
          if (error instanceof FastmossLoginError || error instanceof FastmossVerifyError) {
            const needLogin = error instanceof FastmossLoginError
            Object.assign(shop, { status: 'pending', stageText: needLogin ? '等你登录 FastMoss' : '等你完成 FastMoss 验证' })
            await this.touch(run, {
              status: needLogin ? 'need-login' : 'need-verify',
              stageText: needLogin ? 'FastMoss 登录已失效，登录后点「继续」' : 'FastMoss 要求安全验证，请在弹出的窗口里完成后点「继续」',
            })
            return
          }
          Object.assign(shop, { status: 'failed', stageText: '失败', error: friendlyError(error) })
          await this.touch(run)
        }
      }
      if (flag.cancel) return
      const done = run.shops.filter((shop) => shop.status === 'done' && shop.report)
      if (!done.length) {
        await this.touch(run, { status: 'failed', stageText: run.shops.find((shop) => shop.error)?.error || '没有一家店分析成功' })
        return
      }
      if (done.length >= 2) {
        await this.touch(run, { status: 'comparing', stageText: 'AI 正在对比这几家店' })
        try {
          const raw = await ask(COMPARE_SYSTEM, buildComparePrompt(done.map((shop) => ({ name: shop.name, facts: shop.facts, report: shop.report! }))), 'compare')
          if (flag.cancel) return
          run.compare = normalizeCompare(raw)
          wrote = true
        } catch (error) {
          if (flag.cancel) return
          await this.touch(run, { status: 'failed', stageText: `对比没写出来（${friendlyError(error).replace(/[。.]$/, '')}）。点「继续」重试` })
          return
        }
      }
      if (!run.direction || wrote) {
        // 顺手把「定方向」也整理出来；没整理出来不影响报告和对比，界面上可以再点一次
        await this.touch(run, { stageText: 'AI 正在整理可做的方向' })
        try {
          await this.writeDirections(run, () => flag.cancel)
        } catch (error) {
          if (flag.cancel) return
          run.directionError = friendlyError(error)
        }
        if (flag.cancel) return
      }
      const failed = run.shops.length - done.length
      await this.touch(run, { status: 'done', stageText: failed ? `完成，${failed} 家没分析成功` : '分析完成' })
    } catch (error) {
      if (!flag.cancel) await this.touch(run, { status: 'failed', stageText: friendlyError(error) }).catch(() => undefined)
    } finally {
      if (this.active.get(run.id) === flag) this.active.delete(run.id)
      // 换了人：停在这里，店主回来自动接着分析
      if (flag.paused && this.runs.includes(run)) {
        await this.touch(run, { status: 'cancelled', stageText: '电脑上换了账号，先停在这里，换回来自动接着分析' }).catch(() => undefined)
        resumeWhenBack(() => (this.runs.includes(run) ? this.resume(run.id) : undefined))
      }
    }
  }
}

export const shopBattleService = new ShopBattleService()
