/**
 * 批量改店铺商品（主进程）：补资料、改标题详情、改价格库存、上下架、复制、删除恢复、Excel 批量改的后台队列，操作记录，换图前后对比。
 *  - 同一个店一个一个来，中间隔几秒；不同的店同时改
 *  - 每个商品：先读 → 检查能不能改 → 记下原来的 → 提交 → 再读一次核对，没打算改的变了就停
 *  - 软件中途关掉，重开接着做：动手前都先看店里现在是什么，已经改好的不会重复提交
 * 怎么读、怎么提交由平台插头（shop-platforms）负责，这里不碰平台接口。
 */
import { createHash, randomUUID } from 'node:crypto'
import { zonedDate, type SiShop } from '../../../shared/sellerInventory'
import { platformOf, SHOP_PLATFORMS, storeProductId } from '../../../shared/shopPlatform'
import type { BrandSwapRecord } from '../../../shared/brandTemplates'
import {
  cleanPrice,
  countStatuses,
  EDIT_MAX,
  editKindOf,
  isInfoEdit,
  isSkuEdit,
  effectWindows,
  INFO_KEYS,
  INFO_MAX_LENGTH,
  judgeEffect,
  mergeEffects,
  missingInfo,
  REMOVE_MAX,
  sameInfo,
  STOCK_LIMIT,
  type ChangeKind,
  type ChangePlan,
  type ChangePlanRow,
  type ChangeSkip,
  type CopyEdit,
  type CopyInput,
  type CopyPlan,
  type CopySkip,
  type CopyTarget,
  type EditBatch,
  type EditKind,
  type EditRecordRow,
  type ImageEffect,
  type InfoChoices,
  type InfoEdit,
  type InfoKey,
  type InfoPartial,
  type InfoPlan,
  type InfoSkip,
  type InfoValues,
  type RemovedRow,
  type RemoveEdit,
  type ShelfEdit,
  type SkuChangeInput,
  type SkuEdit,
  type StoreEdit,
  type DetailChangeInput,
  type DetailEdit,
  type DetailIdea,
  type DetailRow,
  type TitleChangeInput,
  type TitleEdit,
  type TitleIdea,
  type TitleRewriteInput,
} from '../../../shared/storeEdits'
import { buildTitleRewritePrompt, cleanTitle, joinTitle, parseTitleRewrite, splitTitle, TITLE_AI_BATCH, titleProblem } from '../../../shared/storeTitles'
import { buildDetailPrompt, DETAIL_AI_BATCH, DETAIL_MAX, DETAIL_MAX_HTML, parseDetailRewrite, readDetailText, sameDetail, writeDetailText, type DetailFacts } from '../../../shared/storeDetails'
import { findBannedWords } from '../../../shared/productLaunch'
import { compareSheet, SHEET_MAX, type SheetApply, type SheetKind, type SheetLang, type SheetPlan } from '../../../shared/storeSheet'
import type { StoreProductRow } from '../../../shared/storeProducts'
import { shopPlatform, type PlatformContext } from '../shop-platforms'
import type { PlatformDetail } from '../shop-platforms/types'
import { cancelPageAsk, inBackground, isQueueCancelled, promotePage } from '../../lib/pageAsk'
import { withShopLock } from '../shop-platforms/shopLock'
import { storeProductsRepo } from '../store-products/repo'
import { changeDetail, changeShelf, changeSkus, changeTitle, copyProduct, hasDetail, isLogin, noAnswer, removeProduct, stopsShop, type ChangeRun } from './changes'
import { storeEditsRepo as repo } from './repo'
import { readStoreSheet, writeStoreSheet } from './sheet'
import { automationAllowed, mayStartJob, onAutomationBack } from '../../lib/teamGate'
import { rememberJobMember } from '../../lib/teamMember'

type Deps = {
  now: () => number
  sleep: (ms: number) => Promise<void>
  shops: () => Promise<SiShop[]>
  session: <T>(shop: SiShop, paths: readonly string[], work: (session: PlatformContext['session']) => Promise<T>) => Promise<T>
  /** 下载一张图，传到 session 这个店 */
  transfer: (session: PlatformContext['session'], url: string, sellerId: string) => Promise<{ uri: string; width: number; height: number }>
  chat: (input: { system: string; prompt: string }) => Promise<string>
  brandWords: () => Promise<{ name?: string; avoid?: string[] }>
  swaps: () => Promise<BrandSwapRecord[]>
  restoreSwap: (input: { shopKey: string; productId: string }) => Promise<unknown>
  checkSwaps: () => Promise<{ done: number; waiting: number }>
}
const brand = async () => (await import('../brand-templates/service')).brandTemplatesService
async function transferImage(session: PlatformContext['session'], url: string, sellerId: string) {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { liveSeller } = await import('../brand-templates/liveProducts')
  const { uploadImage } = await import('../listing-drafts/publisher')
  const dir = await mkdtemp(join(tmpdir(), 'klipmill-copy-'))
  try {
    const file = join(dir, 'image.jpg')
    await liveSeller.download(url, file).catch(() => liveSeller.download(url, file))
    const send = () => uploadImage(session as Parameters<typeof uploadImage>[0], file, sellerId)
    return await send().catch(send)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
const defaultDeps: Deps = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  shops: async () => (await import('../seller-inventory/service')).sellerInventoryService.listShops(),
  session: async (shop, paths, work) => (await import('../listing-drafts/publisher')).withSession(shop, work, paths),
  transfer: transferImage,
  chat: async (input) => {
    const credentials = await (await import('../clone/repo')).cloneRepo.getCredentials()
    const result = await (await import('../clone/unifiedChat')).generateChatCompletion({ credentials, ...input, timeoutMs: 120_000 })
    return text((result as { content?: unknown })?.content)
  },
  brandWords: async () => {
    const { brandMemoryStore } = await import('../content-hub/stores')
    const { brand: own } = await brandMemoryStore.read()
    return { name: text(own.brandName) || undefined, avoid: (own.bannedWords || []).map(text).filter(Boolean) }
  },
  swaps: async () => (await brand()).swapRecords(),
  restoreSwap: async (input) => (await brand()).restoreLive(input),
  checkSwaps: async () => (await brand()).checkLive(),
}
let deps: Deps = defaultDeps
export function setStoreEditsTestDependencies(next: Partial<Deps>) {
  deps = { ...defaultDeps, ...next }
  choices.clear()
}

const text = (value: unknown) => String(value ?? '').trim()
/** 原因给用户看：平台的代号换成一句话，代号留在日志里 */
function reasonOf(error: unknown) {
  const message = text((error as Error)?.message || error)
  if (/LOGIN_REQUIRED|登录过期/.test(message)) return '这个店铺的商家后台登录过期了，先到「店铺管理」重新登录，再点「重试」'
  if (/NEEDS_VERIFY/.test(message)) return 'TikTok 要求拖一下滑块验证：打开这个店的商家后台拖完，再回来点「重试」'
  return /^SELLER_|^\w+: code=/.test(message) ? '商家后台没有响应，稍后再试' : message || '没改成'
}
const own = (message: string) => Object.assign(new Error(message), { own: true })

const contextOf = (shop: SiShop, session: PlatformContext['session']): PlatformContext => ({
  shop: { shopKey: shop.shopKey, region: shop.region, timezone: shop.timezone, sellerId: shop.state?.sellerId },
  session,
  now: deps.now(),
  transfer: (url, sellerId) => deps.transfer(session, url, sellerId),
})

/* ------------------------------------------------------------------ 队列 */

const update = <T extends StoreEdit>(row: T, patch: Partial<T>): T => {
  const next = { ...row, error: undefined, ...patch, updatedAt: deps.now() }
  repo.save([next])
  return next
}
const rowId = (row: Pick<StoreEdit, 'platform' | 'shopKey' | 'productId'>) => storeProductId(row.platform, row.shopKey, row.productId)

/** 店里已经是要的样子了：记成改好，顺手把本机这一行改对 */
function settle(row: InfoEdit, info: InfoPartial, warning?: string) {
  storeProductsRepo.patch(rowId(row), { missing: missingInfo(info), revision: undefined })
  return update(row, { status: 'done', error: warning })
}
/** 只留指纹，不存整份商品内容 */
const printOf = (guard: string) => createHash('sha1').update(guard).digest('hex')

async function fillOne(row: InfoEdit, context: PlatformContext) {
  const adapter = shopPlatform(row.platform)
  const detail = await adapter.readDetail(context, row.productId)
  const target = Object.fromEntries(INFO_KEYS.map((key) => [key, (!row.overwrite && detail.info[key]) || row.values[key]])) as InfoValues
  if (detail.state === 'ready' && sameInfo(detail.info, target)) return void settle(row, detail.info)
  if (detail.state === 'review') {
    // 上次提交后软件关了：它正在审核的就是我们那一份
    if (row.submittedAt) return void update(row, { status: 'review' })
    throw own('这个商品有修改正在审核，等审核完再补')
  }
  if (detail.state === 'draft') throw own('这个商品在商家后台有一份没提交的修改，先到后台草稿里提交或删掉，再来补')
  if (detail.state === 'closed') throw own('这个商品没在售，不能补')

  // 先记下原来的和「马上要提交」，再提交：中途断了也查得到
  let current = update(row, { status: 'running', before: row.before || detail.info, submittedAt: deps.now(), guard: printOf(detail.guard) })
  let failure: unknown
  try {
    await adapter.fillInfo(context, detail, target)
  } catch (error) {
    if (stopsShop(error)) throw error
    failure = error
  }
  if (failure && !noAnswer(failure)) {
    update(current, { submittedAt: undefined })
    throw failure
  }
  // 没等到回答的，看店里到底有没有收下，不重复提交
  const after = await adapter.readDetail(context, row.productId).catch((error) => {
    if (failure) throw failure
    console.warn('[store-edits] 提交后没读到商品', row.productId, reasonOf(error))
    return null
  })
  if (after && after.guard !== detail.guard) {
    throw Object.assign(new Error('资料已提交，但这个商品的标题、价格、规格、图片或其他资料和提交前不一样了，请马上到商家后台看一眼'), { stop: true })
  }
  if (after?.state === 'ready' && sameInfo(after.info, target)) return void settle(current, after.info)
  if (failure && after?.state !== 'review') {
    update(current, { submittedAt: undefined })
    throw failure
  }
  if (after?.state === 'draft') throw own('平台把这次修改存成了草稿，没有提交审核。到商家后台的草稿里看看缺什么')
  storeProductsRepo.patch(rowId(row), { revision: 'review' })
  update(current, { status: 'review' })
}

/** 补资料和复制要过审核，慢一点；改价格、库存、上下架平台马上生效 */
const PAUSE: Record<EditKind, number> = { info: 4_000, title: 4_000, detail: 4_000, copy: 4_000, price: 1_500, stock: 1_500, shelf: 2_000, remove: 2_000 }

async function changeOne(row: StoreEdit, context: PlatformContext) {
  if (isInfoEdit(row)) return await fillOne(row, context)
  const run: ChangeRun = {
    adapter: shopPlatform(row.platform),
    context,
    now: deps.now,
    sleep: deps.sleep,
    update,
    productKey: rowId(row),
    async readSource(source) {
      const shop = (await deps.shops()).find((item) => item.shopKey === source.shopKey)
      if (!shop) throw own('原来的店铺已经删掉了')
      const adapter = shopPlatform(platformOf(shop))
      return await deps.session(shop, adapter.editPaths, (session) => adapter.readDetail(contextOf(shop, session), source.productId)).catch((error) => {
        // 过期的是原来的店，不是正在排队的这个店
        if (isLogin(error)) throw own(`「${shop.name}」的商家后台要重新登录：到「店铺管理」登录后，再点「重试」`)
        if (stopsShop(error)) throw own(`「${shop.name}」要拖一下滑块验证：打开它的商家后台拖完，再点「重试」`)
        throw error
      })
    },
  }
  if (row.kind === 'title') return await changeTitle(row, run)
  if (row.kind === 'detail') return await changeDetail(row, run)
  if (row.kind === 'shelf') return await changeShelf(row, run)
  if (row.kind === 'copy') return await copyProduct(row, run)
  if (row.kind === 'remove') return await removeProduct(row, run)
  if (isSkuEdit(row)) return await changeSkus(row, run)
}

const busyShops = new Map<string, Promise<void>>()

const jobKey = (row: StoreEdit) => `store-edit:${row.id}`
/** 换人登录后只改这个人自己提交的；店主的留着，回来接着改 */
const mayStart = (row: StoreEdit) => mayStartJob({ createdAt: row.createdAt, key: jobKey(row) }, ['editShopProducts'])

async function runShop(shopKey: string) {
  for (;;) {
    const waiting = repo.byStatus(['queued', 'running']).filter((row) => row.shopKey === shopKey && mayStart(row))
    if (!waiting.length) return
    let stopped = ''
    try {
      const shop = (await deps.shops()).find((item) => item.shopKey === shopKey)
      if (!shop) throw new Error('店铺已经删掉了')
      await deps.session(shop, shopPlatform(waiting[0].platform).editPaths, async (session) => {
        let misses = 0
        let first = true
        for (const { id } of waiting) {
          // 排队期间可能点了「停下」
          const row = repo.get(id)
          if (row?.status !== 'queued' && row?.status !== 'running') continue
          if (!mayStart(row)) continue
          if (!first) await deps.sleep(PAUSE[editKindOf(row)] * (1 + Math.random()))
          first = false
          if (repo.get(id)?.status === 'stopped') continue
          try {
            // 上一个商品已经改完、核对完：网页太大或别的事在等，就在这里关掉重开
            await (session as { between?: () => Promise<void> }).between?.()
            // 等的时候可能点了「停下」
            if (repo.get(id)?.status === 'stopped' || !mayStart(row)) continue
            const running = update(repo.get(id) || row, { status: 'running' })
            await withShopLock(shopKey, () => changeOne(running, contextOf(shop, session)))
            misses = 0
          } catch (error) {
            if (isQueueCancelled(error)) throw error
            if (stopsShop(error)) { update(repo.get(id)!, { status: 'queued' }); throw error }
            console.warn('[store-edits] 没改成', editKindOf(row), row.productId, text((error as Error)?.message), text((error as { detail?: string })?.detail))
            update(repo.get(id)!, { status: 'failed', error: reasonOf(error) })
            // 商品自己的问题不算连续失败，后面的照常改
            if (!(error as { own?: boolean })?.own) misses += 1
            if ((error as { stop?: boolean })?.stop) stopped = '前一个商品提交后有异常，先停下来了，这个没动'
            else if (misses >= 3) stopped = '连续三个没改成，先停下来了，这个没动'
            if (stopped) return
          }
        }
      })
    } catch (error) {
      // 排队时点了停下：点停的已经标好了，后来又加的接着排
      if (isQueueCancelled(error)) continue
      console.warn('[store-edits] 这个店停下来了', shopKey, text((error as Error)?.message))
      stopped = reasonOf(error)
    }
    if (stopped) {
      const left = repo.byStatus(['queued', 'running']).filter((row) => row.shopKey === shopKey)
      for (const row of left) update(row, { status: 'stopped', error: stopped })
    }
  }
}

function kick() {
  for (const shopKey of new Set(repo.byStatus(['queued', 'running']).filter(mayStart).map((row) => row.shopKey))) {
    if (busyShops.has(shopKey)) { promotePage(`seller:${shopKey}`); continue }
    const work = runShop(shopKey)
      .catch((error) => console.error('[store-edits] 队列出错', error))
      .finally(() => {
        busyShops.delete(shopKey)
        // 收尾的一瞬间又加了新的
        if (repo.byStatus(['queued']).some((row) => row.shopKey === shopKey && mayStart(row))) kick()
      })
    busyShops.set(shopKey, work)
  }
}

/* ------------------------------------------------------------------ 换图前后对比 */

function effectReader(shops: Map<string, SiShop>) {
  const cache = new Map<string, number | undefined>()
  /** 同期店里其他商品的点击率 */
  const shopRate = (shopKey: string, from: string, to: string) => {
    const key = `${shopKey}|${from}|${to}`
    if (!cache.has(key)) {
      const all = to >= from ? repo.totals(shopKey, from, to) : undefined
      cache.set(key, all?.viewers ? all.clickUsers / all.viewers : undefined)
    }
    return cache.get(key)
  }
  return (swap: BrandSwapRecord): ImageEffect | undefined => {
    const shop = shops.get(swap.shopKey)
    if (!shop || !swap.submittedAt || swap.status === 'failed') return undefined
    const date = (at: number) => zonedDate(at, shop.timezone)
    const window = effectWindows(date(swap.submittedAt), date(deps.now()), swap.restoredAt ? date(swap.restoredAt) : undefined)
    const read = ({ from, to }: { from: string; to: string }) => (to >= from ? repo.totals(swap.shopKey, from, to, swap.productId) : { days: 0, viewers: 0, clickUsers: 0, buyers: 0, orders: 0 })
    return judgeEffect({
      day: window.day,
      before: read(window.before),
      after: read(window.after),
      shopBefore: shopRate(swap.shopKey, window.before.from, window.before.to),
      shopAfter: shopRate(swap.shopKey, window.after.from, window.after.to),
    })
  }
}

/* ------------------------------------------------------------------ 对外 */

const choices = new Map<string, { at: number; value: Promise<InfoChoices> }>()
/** 刚读过的商品资料，AI 写详情用；关掉软件就没了 */
const facts = new Map<string, DetailFacts>()
const CHOICES_MS = 30 * 60_000
const RECENT = 60

export const storeEditsService = {
  /** 选中的商品里哪些能补、哪些跳过；只看本机，马上出结果 */
  async planInfo(input: { ids: string[]; overwrite?: boolean }): Promise<InfoPlan> {
    const names = new Map((await deps.shops()).map((shop) => [shop.shopKey, shop.name]))
    const busy = busyProducts()
    const plan: InfoPlan = { ready: [], skipped: {}, tried: repo.everDone('info') }
    const skip = (reason: InfoSkip, count = 1) => { plan.skipped[reason] = (plan.skipped[reason] || 0) + count }
    await eachProduct(input?.ids, (product) => {
      if (!names.has(product.shopKey) || !SHOP_PLATFORMS[product.platform]?.capabilities.fillInfo) skip('platform')
      else if (busy.has(product.id)) skip('busy')
      else if (product.status !== 'live') skip('notLive')
      else if (product.revision) skip(product.revision)
      else if (!product.missing) skip('unknown')
      else if (!product.missing.length && !input.overwrite) skip('complete')
      else if (plan.ready.length >= EDIT_MAX) skip('tooMany')
      else plan.ready.push({ id: product.id, title: product.title, thumb: product.image?.thumb || '', shopKey: product.shopKey, shopName: names.get(product.shopKey)!, missing: product.missing as InfoKey[] })
    })
    return plan
  },

  /** 可以选的原产国、这个店以前填的整套资料。要连一次商家后台，结果记半小时 */
  async infoChoices(input: { id: string; lang?: string }): Promise<InfoChoices> {
    const [product] = storeProductsRepo.get([String(input?.id || '')])
    const shop = product && (await deps.shops()).find((item) => item.shopKey === product.shopKey)
    if (!product || !shop) throw new Error('这个商品已经不在店铺里了')
    const lang = text(input.lang) || 'zh'
    const key = `${shop.shopKey}|${lang}`
    const known = choices.get(key)
    if (known && deps.now() - known.at < CHOICES_MS) return await known.value
    const adapter = shopPlatform(product.platform)
    const value = deps.session(shop, adapter.editPaths, (session) => adapter.infoChoices(contextOf(shop, session), product.productId, lang)).catch((error) => {
      choices.delete(key)
      throw new Error(reasonOf(error))
    })
    choices.set(key, { at: deps.now(), value })
    return await value
  },

  async fillInfo(input: { ids: string[]; values: InfoValues; overwrite?: boolean }) {
    const values = Object.fromEntries(INFO_KEYS.map((key) => [key, text(input?.values?.[key]).replace(/\s+/g, ' ')])) as InfoValues
    if (INFO_KEYS.some((key) => !values[key])) throw new Error('原产国、负责单位名称和地址都要填')
    if (INFO_KEYS.some((key) => values[key].length > INFO_MAX_LENGTH)) throw new Error(`每一项最多 ${INFO_MAX_LENGTH} 个字`)
    const plan = await this.planInfo(input)
    if (!plan.ready.length) throw new Error('选中的商品里没有要补的')
    const batchId = randomUUID()
    const now = deps.now()
    repo.save(plan.ready.map((row) => ({ id: randomUUID(), batchId, platform: row.id.slice(0, row.id.indexOf(':')) as InfoEdit['platform'], shopKey: row.shopKey, productId: row.id.slice(row.id.lastIndexOf(':') + 1), title: row.title, thumb: row.thumb, status: 'queued', overwrite: Boolean(input.overwrite), values, createdAt: now, updatedAt: now })))
    kick()
    return { batchId, count: plan.ready.length }
  },

  /* ---- 改价格、改库存、上下架 ---- */

  /** 选中的商品里哪些能改、哪些跳过；只看本机，马上出结果 */
  async planChange(input: { ids: string[]; kind: ChangeKind }): Promise<ChangePlan> {
    const kind = input?.kind
    const shelf = kind === 'live' || kind === 'off'
    const words = kind === 'title' || kind === 'detail'
    const shops = new Map((await deps.shops()).map((shop) => [shop.shopKey, shop]))
    const busy = busyProducts()
    const plan: ChangePlan = { ready: [], skipped: {}, tried: repo.everDone(shelf ? 'shelf' : kind) }
    const reasonToSkip = (product: StoreProductRow): ChangeSkip | undefined => {
      const can = SHOP_PLATFORMS[product.platform]?.capabilities
      if (!shops.has(product.shopKey) || !(kind === 'remove' ? can?.remove : shelf ? can?.shelf : words ? can?.editTitle : can?.editSkus)) return 'platform'
      if (busy.has(product.id)) return 'busy'
      if (product.status === 'unknown') return 'unknown'
      // 草稿删了能不能找回来没核实过，不在这里删；有修改没完成的先处理完
      if (kind === 'remove') return product.status === 'draft' ? 'isDraft' : product.status === 'live' || product.status === 'off' ? product.revision : 'review'
      if (kind === 'live') return product.status === 'live' ? 'live' : product.status === 'off' ? undefined : 'notOff'
      if (product.status !== 'live') return 'notLive'
      if (kind === 'off') return undefined
      if (product.revision) return product.revision
      // 缺必填资料的，平台只会存成草稿，不会提交审核
      if (words) return product.missing?.length ? 'info' : undefined
      if (!product.skus.length || product.skuCount === undefined || product.skus.length < product.skuCount || (kind === 'price' && product.skus.some((sku) => !sku.price))) return 'noPrice'
      return undefined
    }
    await eachProduct(input?.ids, (product) => {
      const reason = reasonToSkip(product) || (plan.ready.length >= (kind === 'detail' ? DETAIL_MAX : kind === 'remove' ? REMOVE_MAX : EDIT_MAX) ? 'tooMany' : undefined)
      if (reason) plan.skipped[reason] = (plan.skipped[reason] || 0) + 1
      else plan.ready.push({ ...planRow(product, shops.get(product.shopKey)!.name), region: shops.get(product.shopKey)!.region })
    })
    return plan
  },

  /** 按预览里确认过的数改：每个规格从多少改成多少都写明，动手前会再和店里核对 */
  async changeSkus(input: SkuChangeInput) {
    return start(await this.skuRows(input))
  },
  async skuRows(input: SkuChangeInput): Promise<SkuEdit[]> {
    const kind = input?.kind
    if (kind !== 'price' && kind !== 'stock') throw new Error('没有说要改什么')
    const wanted = new Map((input.items || []).map((item) => [String(item.id), item.skus || []]))
    const plan = await this.planChange({ ids: [...wanted.keys()], kind })
    const now = deps.now()
    const batchId = randomUUID()
    return plan.ready.flatMap((row): SkuEdit[] => {
      const names = new Map(row.skus.map((sku) => [sku.skuId, sku.name]))
      const skus = wanted.get(row.id)!.filter((sku) => names.has(sku.skuId)).map((sku) => {
        const value = { skuId: sku.skuId, name: names.get(sku.skuId)!, from: Number(sku.from), to: Number(sku.to), ...(sku.by === undefined ? {} : { by: Number(sku.by) }) }
        if (kind === 'price' && (!Number.isFinite(value.from) || cleanPrice(value.to, row.currency) !== value.to)) throw new Error('新价格要大于 0')
        if (kind === 'stock' && (!Number.isInteger(value.to) || value.to < 0 || value.to > STOCK_LIMIT || (value.by !== undefined && !Number.isInteger(value.by)))) throw new Error(`库存要填 0 到 ${STOCK_LIMIT} 的整数`)
        return value
      }).filter((sku) => (sku.by === undefined ? sku.to !== sku.from : sku.by !== 0))
      return skus.length ? [{ ...newRow(row, batchId, now), kind, currency: row.currency, skus }] : []
    })
  },

  /** 按预览里确认过的标题改 */
  async changeTitles(input: TitleChangeInput) {
    return start(await this.titleRows(input))
  },
  async titleRows(input: TitleChangeInput): Promise<TitleEdit[]> {
    const wanted = new Map((input?.items || []).map((item) => [String(item.id), item]))
    const plan = await this.planChange({ ids: [...wanted.keys()], kind: 'title' })
    const batchId = randomUUID()
    const now = deps.now()
    return plan.ready.flatMap((row): TitleEdit[] => {
      const item = wanted.get(row.id)!
      const to = cleanTitle(item.to)
      if (to === String(item.from)) return []
      if (titleProblem(to, row.region || '')) throw new Error(`标题要 25 到 255 个字符，不能有中文：${to.slice(0, 60)}`)
      return [{ ...newRow(row, batchId, now), kind: 'title', from: String(item.from), to }]
    })
  },

  /** AI 重写一小批标题：开头编号和末尾款号不给 AI 看，写完原样接回去。只给建议，不改店铺 */
  async rewriteTitles(input: TitleRewriteInput): Promise<TitleIdea[]> {
    const regions = new Map((await deps.shops()).map((shop) => [shop.shopKey, shop.region]))
    const products = storeProductsRepo.get((input?.ids || []).map(String).slice(0, TITLE_AI_BATCH))
    const brandWords = await deps.brandWords().catch(() => ({}))
    const ideas: TitleIdea[] = []
    for (const region of new Set(products.map((product) => regions.get(product.shopKey) || ''))) {
      const rows = products.filter((product) => (regions.get(product.shopKey) || '') === region).map((product) => ({ product, ...splitTitle(product.title) }))
      const write = async (avoid?: string[]) => parseTitleRewrite(await deps.chat({
        system: 'You write e-commerce product titles for TikTok Shop. Reply with JSON only.',
        prompt: buildTitleRewritePrompt({ titles: rows.map((row) => row.body), region, want: text(input.want).slice(0, 200), brand: brandWords, avoid }),
      }), rows.length)
      let found = await write()
      // 有违禁词就带着这些词重写一次
      const banned = region === 'VN' ? findBannedWords(found.map((item) => item?.title || '').join('\n'), 'VN') : []
      if (banned.length) found = await write(banned).catch(() => found)
      rows.forEach(({ product, number, code }, index) => {
        const item = found[index]
        if (item) ideas.push({ id: product.id, title: joinTitle(number, item.title, code), zh: item.zh })
      })
    }
    if (products.length && !ideas.length) throw new Error('AI 没写出标题，请重试')
    return ideas
  },

  /* ---- 改详情 ---- */

  /** 读几个商品现在的详情。读到的资料留着给 AI 写时用 */
  async readDetails(ids: string[]): Promise<DetailRow[]> {
    const products = storeProductsRepo.get((Array.isArray(ids) ? ids : []).map(String).slice(0, DETAIL_MAX))
    const shops = await deps.shops()
    const found = new Map<string, DetailRow>()
    for (const shopKey of new Set(products.map((product) => product.shopKey))) {
      const mine = products.filter((product) => product.shopKey === shopKey)
      const shop = shops.find((item) => item.shopKey === shopKey)
      const fail = (error: string) => { for (const { id } of mine) if (!found.has(id)) found.set(id, { id, html: '', text: '', images: 0, error }) }
      if (!shop) { fail('店铺已经删掉了'); continue }
      const adapter = shopPlatform(mine[0].platform)
      try {
        await deps.session(shop, adapter.editPaths, async (session) => {
          for (const product of mine) {
            try {
              const detail = await adapter.readDetail(contextOf(shop, session), product.productId)
              const parsed = readDetailText(detail.description)
              facts.delete(product.id)
              facts.set(product.id, { title: detail.title, text: parsed?.text || '', props: detail.facts, options: detail.skus.map((sku) => sku.name).filter(Boolean) })
              if (facts.size > 200) facts.delete(facts.keys().next().value!)
              found.set(product.id, parsed
                ? { id: product.id, html: detail.description, text: parsed.text, images: parsed.images.length }
                : { id: product.id, html: '', text: '', images: 0, error: '这个详情的排版比较复杂，软件改不了，请到商家后台改' })
            } catch (error) {
              if (stopsShop(error)) throw error
              found.set(product.id, { id: product.id, html: '', text: '', images: 0, error: reasonOf(error) })
            }
          }
        })
      } catch (error) { fail(reasonOf(error)) }
    }
    return products.map((product) => found.get(product.id)!)
  },

  async changeDetails(input: DetailChangeInput) {
    const wanted = new Map((input?.items || []).map((item) => [String(item.id), item]))
    const plan = await this.planChange({ ids: [...wanted.keys()], kind: 'detail' })
    const batchId = randomUUID()
    const now = deps.now()
    const rows = plan.ready.flatMap((row): DetailEdit[] => {
      const item = wanted.get(row.id)!
      const from = String(item.from ?? '')
      const old = readDetailText(from)
      if (!old) throw new Error('这个详情的排版比较复杂，软件改不了，请到商家后台改')
      if (sameDetail(old.text, item.text)) return []
      const to = writeDetailText(from, item.text)
      const made = readDetailText(to)
      if (!to || !made || made.images.length !== old.images.length) throw new Error(`详情不能是空的：${row.title.slice(0, 60)}`)
      if (to.length > DETAIL_MAX_HTML) throw new Error(`详情太长了，删短一点：${row.title.slice(0, 60)}`)
      return [{ ...newRow(row, batchId, now), kind: 'detail', from, to }]
    })
    if (!rows.length) throw new Error('没有要改的')
    repo.save(rows)
    kick()
    return { batchId, count: rows.length }
  },

  /** AI 写一小批详情文字，只用商品自己的标题、资料和规格。只给建议，不改店铺 */
  async rewriteDetails(input: TitleRewriteInput): Promise<DetailIdea[]> {
    const regions = new Map((await deps.shops()).map((shop) => [shop.shopKey, shop.region]))
    const products = storeProductsRepo.get((input?.ids || []).map(String).slice(0, DETAIL_AI_BATCH)).filter((product) => facts.has(product.id))
    const own = await deps.brandWords().catch(() => ({ avoid: [] as string[] }))
    const ideas: DetailIdea[] = []
    for (const region of new Set(products.map((product) => regions.get(product.shopKey) || ''))) {
      const rows = products.filter((product) => (regions.get(product.shopKey) || '') === region)
      const write = async (avoid: string[] = []) => parseDetailRewrite(await deps.chat({
        system: 'You write e-commerce product descriptions for TikTok Shop. Reply with JSON only.',
        prompt: buildDetailPrompt({ products: rows.map((product) => facts.get(product.id)!), region, want: text(input.want).slice(0, 200), avoid: [...avoid, ...(own.avoid || [])] }),
      }), rows.length)
      let found = await write()
      const banned = region === 'VN' ? findBannedWords(found.map((item) => item?.text || '').join('\n'), 'VN') : []
      if (banned.length) found = await write(banned).catch(() => found)
      rows.forEach((product, index) => { if (found[index]) ideas.push({ id: product.id, ...found[index]! }) })
    }
    if (!ideas.length) throw new Error('AI 没写出详情，请重试')
    return ideas
  },

  async setShelf(input: { ids: string[]; to: 'live' | 'off' }) {
    const to = input?.to
    if (to !== 'live' && to !== 'off') throw new Error('没有说上架还是下架')
    const plan = await this.planChange({ ids: input.ids, kind: to })
    if (!plan.ready.length) throw new Error(to === 'live' ? '选中的商品里没有能上架的' : '选中的商品里没有在售的')
    const batchId = randomUUID()
    const now = deps.now()
    repo.save(plan.ready.map((row): ShelfEdit => ({ ...newRow(row, batchId, now), kind: 'shelf', to })))
    kick()
    return { batchId, count: plan.ready.length }
  },

  /* ---- 删除、恢复 ---- */

  async remove(input: { ids: string[] }) {
    const plan = await this.planChange({ ids: input?.ids, kind: 'remove' })
    if (!plan.ready.length) throw new Error('选中的商品里没有能删除的')
    const batchId = randomUUID()
    const now = deps.now()
    return start(plan.ready.map((row): RemoveEdit => ({ ...newRow(row, batchId, now), kind: 'remove', to: 'gone' })))
  },

  /** 一个店里已经删除的商品，直接问平台：在商家后台删的也在里面 */
  async removed(input: { shopKey: string }): Promise<RemovedRow[]> {
    const shop = (await deps.shops()).find((item) => item.shopKey === input?.shopKey)
    if (!shop) throw new Error('先选一个店铺')
    const adapter = shopPlatform(platformOf(shop))
    const rows = await deps.session(shop, adapter.editPaths, (session) => adapter.readRemoved(contextOf(shop, session))).catch((error) => { throw new Error(reasonOf(error)) })
    const busy = busyProducts()
    return rows.map((row) => (busy.has(storeProductId(adapter.id, shop.shopKey, row.productId)) ? { ...row, busy: true } : row))
  },

  async bringBack(input: { shopKey: string; items: Array<Pick<RemovedRow, 'productId' | 'title' | 'thumb'>> }) {
    const shop = (await deps.shops()).find((item) => item.shopKey === input?.shopKey)
    if (!shop) throw new Error('先选一个店铺')
    const platform = platformOf(shop)
    const busy = busyProducts()
    const batchId = randomUUID()
    const now = deps.now()
    const items = new Map((input.items || []).map((item) => [text(item.productId), item]))
    return start([...items].filter(([productId]) => productId && !busy.has(storeProductId(platform, shop.shopKey, productId))).slice(0, REMOVE_MAX)
      .map(([productId, item]): RemoveEdit => ({ id: randomUUID(), batchId, platform, shopKey: shop.shopKey, productId, title: text(item.title), thumb: text(item.thumb), status: 'queued', createdAt: now, updatedAt: now, kind: 'remove', to: 'back' })))
  },

  /* ---- Excel 批量改 ---- */

  /** 导出成表格：一个规格一行 */
  async sheet(input: { ids: string[]; lang?: SheetLang }) {
    const ids = [...new Set((input?.ids || []).map(String))]
    if (ids.length > SHEET_MAX) throw new Error(`一次最多导出 ${SHEET_MAX} 个商品，先筛选一下再导出`)
    const products: StoreProductRow[] = []
    await eachProduct(ids, (product) => { if (product.skus.length && product.status !== 'draft') products.push(product) })
    if (!products.length) throw new Error('没有能导出的商品')
    return { data: writeStoreSheet(products, input.lang === 'en' || input.lang === 'vi' ? input.lang : 'zh'), count: products.length }
  },

  /** 看导进来的表格改了哪些；只看本机，不改店铺 */
  async planSheet(input: { file: string; data: Buffer }): Promise<SheetPlan> {
    const { lines, origins } = readStoreSheet(input.data)
    const shops = new Map((await deps.shops()).map((shop) => [shop.shopKey, { name: shop.name, region: shop.region }]))
    const products = new Map<string, StoreProductRow>()
    await eachProduct(origins.map((origin) => origin.id), (product) => products.set(product.id, product))
    const { items, problems } = compareSheet(lines, origins, products, shops)
    const skipped: SheetPlan['skipped'] = []
    let tried = true
    const allow = async (kind: SheetKind) => {
      const ids = items.filter((item) => (kind === 'title' ? item.newTitle : item[kind].length)).map((item) => item.id)
      const plan = await this.planChange({ ids, kind })
      if (ids.length && !plan.tried) tried = false
      for (const [reason, count] of Object.entries(plan.skipped)) skipped.push({ kind, reason: reason as ChangeSkip, count: count! })
      return new Set(plan.ready.map((row) => row.id))
    }
    const [price, stock, title] = [await allow('price'), await allow('stock'), await allow('title')]
    const usable = items.map((item) => ({ ...item, newTitle: title.has(item.id) ? item.newTitle : undefined, price: price.has(item.id) ? item.price : [], stock: stock.has(item.id) ? item.stock : [] }))
    return { file: input.file, tried, problems, skipped, items: usable.filter((item) => item.newTitle || item.price.length || item.stock.length) }
  },

  /** 按预览里看过的改：价格、库存马上生效，先做；标题要审核，审核期间别的改不了，放最后 */
  async applySheet(input: SheetApply) {
    const items = input?.items || []
    const skus = (kind: 'price' | 'stock') => this.skuRows({ kind, items: items.filter((item) => item[kind]?.length).map((item) => ({ id: item.id, skus: item[kind].map(({ skuId, from, to }) => ({ skuId, from, to })) })) })
    const rows = [...await skus('price'), ...await skus('stock'), ...await this.titleRows({ items: items.filter((item) => item.newTitle).map((item) => ({ id: item.id, from: item.title, to: item.newTitle! })) })]
    return { ...start(rows), count: new Set(rows.map(rowId)).size }
  },

  /* ---- 复制到别的店 ---- */

  /** 能复制到哪些店：同一个平台、同一个国家的别的店 */
  async copyTargets(input: { ids: string[] }): Promise<CopyTarget[]> {
    const shops = await deps.shops()
    const from = new Set<string>()
    await eachProduct(input?.ids, (product) => from.add(product.shopKey))
    const sources = shops.filter((shop) => from.has(shop.shopKey))
    return shops
      .filter((shop) => SHOP_PLATFORMS[platformOf(shop)]?.capabilities.copy && sources.some((source) => source.shopKey !== shop.shopKey && sameMarket(source, shop)))
      .map((shop) => ({ shopKey: shop.shopKey, name: shop.name, loggedIn: shop.loginState !== 'expired' }))
  },

  /** 目标店里已经有的同款一起列出来，由用户决定跳过还是再上一个 */
  async planCopy(input: { ids: string[]; shopKey: string; mode?: CopyInput['mode'] }): Promise<CopyPlan> {
    const shops = new Map((await deps.shops()).map((shop) => [shop.shopKey, shop]))
    const target = shops.get(text(input?.shopKey))
    if (!target) throw new Error('先选要复制到哪个店')
    const copied = new Map(repo.copiesTo(target.shopKey).map((row) => [`${row.source.shopKey}:${row.source.productId}`, row.status]))
    const plan: CopyPlan = { ready: [], skipped: {}, tried: repo.everDone('copy') }
    const found: StoreProductRow[] = []
    const reasonToSkip = (product: StoreProductRow): CopySkip | undefined => {
      const source = shops.get(product.shopKey)
      if (!source || source.shopKey === target.shopKey || !sameMarket(source, target) || !SHOP_PLATFORMS[product.platform]?.capabilities.copy) return 'noShop'
      const before = copied.get(`${product.shopKey}:${product.productId}`)
      if (before) return before === 'queued' || before === 'running' ? 'busy' : 'copied'
      if (product.status === 'unknown') return 'unknown'
      if (product.status === 'draft' || product.revision) return 'draft'
      if (input.mode === 'live' && product.missing?.length) return 'info'
      return found.length >= EDIT_MAX ? 'tooMany' : undefined
    }
    await eachProduct(input?.ids, (product) => {
      const reason = reasonToSkip(product)
      if (reason) plan.skipped[reason] = (plan.skipped[reason] || 0) + 1
      else found.push(product)
    })
    const links = storeProductsRepo.byCodes([...new Set(found.flatMap((product) => product.codes))], [target.shopKey])
    const titles = storeProductsRepo.byTitles(found.map((product) => product.title), target.shopKey)
    for (const product of found) {
      const same = new Map([...product.codes.flatMap((code) => links.get(code) || []).map((link) => link.product), ...(titles.get(product.title) || [])].map((item) => [item.id, item]))
      plan.ready.push({ ...planRow(product, shops.get(product.shopKey)!.name), existing: [...same.values()].map((item) => ({ id: item.id, title: item.title, thumb: item.image?.thumb || '' })) })
    }
    return plan
  },

  async copy(input: CopyInput) {
    if (input?.mode !== 'draft' && input?.mode !== 'live') throw new Error('先选存草稿还是直接提交审核')
    const stock = Number(input.stock)
    if (!Number.isInteger(stock) || stock < 0 || stock > STOCK_LIMIT) throw new Error(`库存要填 0 到 ${STOCK_LIMIT} 的整数`)
    const plan = await this.planCopy(input)
    if (!plan.ready.length) throw new Error('选中的商品里没有能复制的')
    const codes = new Map(storeProductsRepo.get(plan.ready.map((row) => row.id)).map((product) => [product.id, product.codes]))
    const batchId = randomUUID()
    const now = deps.now()
    repo.save(plan.ready.map((row): CopyEdit => {
      const base = newRow(row, batchId, now)
      return { ...base, kind: 'copy', shopKey: input.shopKey, productId: '', source: { shopKey: base.shopKey, productId: base.productId }, codes: codes.get(row.id) || [], mode: input.mode, stock, ...(input.rule ? { rule: input.rule } : {}) }
    }))
    kick()
    return { batchId, count: plan.ready.length }
  },

  /** 停下：排队的不做了；正在改的那一个会做完 */
  stop(batchId: string) {
    const rows = repo.batch(String(batchId)).filter((row) => row.status === 'queued')
    for (const row of rows) update(row, { status: 'stopped' })
    // 都停了：还在排队等网页的也不用等了
    if (!repo.byStatus(['queued', 'running']).length) cancelPageAsk('store-edit')
    return { count: rows.length }
  },

  /** 没改成的、停下来的重新排队 */
  retry(batchId: string) {
    const rows = repo.batch(String(batchId)).filter((row) => row.status === 'failed' || row.status === 'stopped')
    for (const row of rows) {
      rememberJobMember(jobKey(row))
      update(row, { status: 'queued' })
    }
    kick()
    return { count: rows.length }
  },

  async records(): Promise<{ batches: EditBatch[]; running: boolean }> {
    const shops = new Map((await deps.shops()).map((shop) => [shop.shopKey, shop]))
    const nameOf = (shopKey: string) => shops.get(shopKey)?.name || ''
    const effectOf = effectReader(shops)
    const batches: EditBatch[] = []
    const add = (batch: Omit<EditBatch, 'shopNames' | 'counts'>) => batches.push({ ...batch, shopNames: [...new Set(batch.rows.map((row) => row.shopName).filter(Boolean))], counts: countStatuses(batch.rows) })

    for (const rows of repo.recent(RECENT)) {
      add({
        id: rows[0].batchId,
        kind: editKindOf(rows[0]),
        at: rows[0].createdAt,
        restores: Boolean(rows[0].restores),
        ...(rows[0].kind === 'shelf' ? { shelf: rows[0].to } : {}),
        ...(rows[0].kind === 'remove' ? { place: rows[0].to } : {}),
        ...(rows[0].kind === 'copy' ? { mode: rows[0].mode, fromShops: [...new Set(rows.map((row) => nameOf((row as CopyEdit).source.shopKey)).filter(Boolean))] } : {}),
        // 平台不许把必填资料清空：原来就有、被改掉的才能改回去
        canRestore: rows.some(restorable),
        rows: rows.map((row): EditRecordRow => {
          // 复制的点开看原来的商品：新建的要更新店铺后本机才有
          const from = row.kind === 'copy' ? row.source : row
          return {
            id: storeProductId(row.platform, from.shopKey, from.productId), productId: from.productId, shopKey: row.shopKey, shopName: nameOf(row.shopKey), title: row.title, thumb: row.thumb, status: row.status, at: row.updatedAt, error: row.error,
            ...(isInfoEdit(row) ? { before: row.before, values: row.values } : {}),
            ...(row.kind === 'title' ? { titles: { from: row.from, to: row.to } } : {}),
            ...(row.kind === 'detail' ? { texts: { from: readDetailText(row.from)?.text || '', to: readDetailText(row.to)?.text || '' } } : {}),
            ...(isSkuEdit(row) ? { skus: row.skus, currency: row.currency } : {}),
          }
        }),
      })
    }

    const groups = new Map<string, BrandSwapRecord[]>()
    for (const swap of (await deps.swaps()).sort((a, b) => b.at - a.at)) {
      // 以前换的没有批次：同一天同一个店的放一起
      const key = swap.batch || `${swap.shopKey}:${zonedDate(swap.at, shops.get(swap.shopKey)?.timezone || 'Asia/Ho_Chi_Minh')}`
      const group = groups.get(key)
      if (group) group.push(swap)
      else groups.set(key, [swap])
    }
    for (const [id, swaps] of [...groups].slice(0, RECENT)) {
      const rows = swaps.map((swap): EditRecordRow => ({ id: storeProductId(platformOf(shops.get(swap.shopKey)), swap.shopKey, swap.productId), productId: swap.productId, shopKey: swap.shopKey, shopName: nameOf(swap.shopKey), title: swap.name, thumb: swap.afterImage || swap.beforeImage || '', status: swap.status, at: swap.at, error: swap.error, beforeImage: swap.beforeImage, afterImage: swap.afterImage, effect: effectOf(swap) }))
      add({
        id, kind: 'images', at: swaps[0].at, rows,
        canRestore: swaps.some((swap) => swap.canRestore),
        // 已经换回原图的不算进整批的结果
        effect: mergeEffects(rows.filter((row) => row.effect && row.status !== 'restored').map((row) => row.effect!)),
      })
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    batches.sort((a, b) => b.at - a.at)
    return { batches, running: batches.some((batch) => batch.counts.queued + batch.counts.running > 0) }
  },

  /** 恢复：图换回备份的原图；资料改回原来填的 */
  async restore(input: { batchId: string; productId?: string }) {
    const rows = repo.batch(String(input?.batchId || '')).filter((row) => restorable(row) && (!input.productId || row.productId === input.productId))
    if (rows.length) {
      const batchId = randomUUID()
      const now = deps.now()
      repo.save(rows.map((row) => ({ ...undo(row), id: randomUUID(), batchId, status: 'queued' as const, error: undefined, submittedAt: undefined, restores: row.batchId, createdAt: now, updatedAt: now })))
      for (const row of rows) update(row, { status: 'restored' })
      kick()
      return { done: rows.length, failed: [] as Array<{ title: string; error: string }> }
    }
    const batch = (await this.records()).batches.find((item) => item.id === input?.batchId && item.kind === 'images')
    const able = new Set((await deps.swaps()).filter((swap) => swap.canRestore).map((swap) => `${swap.shopKey}:${swap.productId}`))
    const targets = (batch?.rows || []).filter((row) => able.has(`${row.shopKey}:${row.productId}`) && (!input.productId || row.productId === input.productId))
    if (!targets.length) throw new Error('这条记录没有能恢复的商品')
    const failed: Array<{ title: string; error: string }> = []
    for (const [index, row] of targets.entries()) {
      if (index) await deps.sleep(3_000)
      try {
        await deps.restoreSwap({ shopKey: row.shopKey, productId: row.productId })
      } catch (error) {
        failed.push({ title: row.title, error: reasonOf(error) })
        if (stopsShop(error)) break
      }
    }
    return { done: targets.length - failed.length, failed }
  },

  /** 看审核结果 */
  /** 看审核结果。自动检查和手动点同时来时，共用同一次 */
  check() {
    checking ||= runCheck().finally(() => { checking = null })
    return checking
  },

  /** 软件重新打开：没做完的接着做 */
  resume() {
    kick()
    onAutomationBack(kick)
    scheduleAutoCheck()
  },
  async idle() {
    while (busyShops.size) await Promise.all(busyShops.values())
  },

  /* ---- 给云同步用 ---- */
  syncExport() {
    return [...repo.batchTimes()].map(([id, { at, busy }]) => ({ id, updatedAt: at, busy, rows: () => repo.batch(id) }))
  },
  syncApply(rows: StoreEdit[]) {
    if (Array.isArray(rows) && rows.length) repo.save(rows.filter((row) => row?.id && row.batchId && (row.productId || row.kind === 'copy') && !['queued', 'running'].includes(row.status)))
  },
}

let checking: Promise<{ done: number; waiting: number; errors: string[]; verify: Array<{ shopKey: string; name: string }> }> | null = null
/** 每次每个店最多单独读这么多个商品详情：读多了 TikTok 会要求拖滑块，剩下的下次接着查 */
const DETAIL_READS_PER_CHECK = 30
async function runCheck() {
  let done = 0
  let waiting = 0
  const errors: string[] = []
  /** 要拖滑块的店：界面上给按钮，让用户打开商家后台自己拖（软件不替人过验证） */
  const verify: Array<{ shopKey: string; name: string }> = []
  const rows = repo.byStatus(['review'])
  const shops = await deps.shops()
  for (const shopKey of new Set(rows.map((row) => row.shopKey))) {
    const shop = shops.find((item) => item.shopKey === shopKey)
    if (!shop) continue
    const mine = rows.filter((row) => row.shopKey === shopKey)
    const adapter = shopPlatform(mine[0].platform)
    let checked = 0
    try {
      await deps.session(shop, adapter.editPaths, async (session) => {
        const context = contextOf(shop, session)
        // 先一次读完商品列表看审核状态，只有审核过了、要核对内容的才单独读详情（以前一个个读，几百个会触发滑块，一直查不完）
        const briefs = adapter.readBriefs ? await adapter.readBriefs(context).catch(() => null) : null
        let reads = 0
        const full = async (productId: string) => {
          if (reads >= DETAIL_READS_PER_CHECK) return null
          reads += 1
          return await adapter.readDetail(context, productId)
        }
        for (const row of mine) {
          const brief = briefs?.get(row.productId)
          let detail: PlatformDetail | null
          if (brief && brief.state !== 'ready') detail = brief
          else if (row.kind === 'title' || row.kind === 'shelf' || row.kind === 'copy') detail = brief || (reads < DETAIL_READS_PER_CHECK ? (reads += 1, await adapter.readBrief(context, row.productId, true)) : null)
          else detail = await full(row.productId)
          checked += 1
          // 这次读不过来的：算还在审核，下次接着查
          if (!detail) { waiting += 1; continue }
          if (row.kind === 'shelf' || row.kind === 'copy') {
            if (detail.state === 'ready') {
              if (row.kind === 'shelf') storeProductsRepo.patch(rowId(row), { status: 'live' })
              update(row, { status: 'done', error: row.error })
              done += 1
            } else if (detail.status === 'review' || deps.now() - (row.submittedAt || row.updatedAt) < 3600_000) waiting += 1
            else update(row, { status: 'failed', error: row.kind === 'copy' ? '平台没有通过这个商品，到商家后台看原因' : '平台没有让这个商品上架，到商家后台看原因' })
            continue
          }
          if (row.kind === 'title' || row.kind === 'detail') {
            if (detail.state === 'ready' && (row.kind === 'title' ? detail.title === row.to : hasDetail(detail.description, row.to))) {
              storeProductsRepo.patch(rowId(row), { ...(row.kind === 'title' ? { title: row.to } : {}), revision: undefined })
              update(row, { status: 'done' })
              done += 1
            } else if (detail.state === 'review' || deps.now() - (row.submittedAt || row.updatedAt) < 3600_000) waiting += 1
            else {
              storeProductsRepo.patch(rowId(row), { revision: detail.state === 'draft' ? 'draft' : undefined })
              update(row, { status: 'failed', error: `平台没有采用新${row.kind === 'title' ? '标题' : '详情'}，到商家后台看原因` })
            }
            continue
          }
          if (!isInfoEdit(row)) continue
          const target = row.overwrite ? row.values : { ...row.values, ...row.before }
          if (detail.state === 'ready' && sameInfo(detail.info, target)) {
            // 审核通过后才换上新内容：这时再和提交前比一次，变了就说出来，没提交的先不提交
            const changed = Boolean(row.guard && row.guard !== printOf(detail.guard))
            settle(row, detail.info, changed ? '资料补上了，但有商品的标题、价格、规格、图片或其他资料和提交前不一样。如果不是你自己改的，到商家后台看一眼' : undefined)
            if (changed) for (const next of repo.byStatus(['queued'])) if (next.shopKey === shopKey) update(next, { status: 'stopped', error: '前面有商品审核后和提交前不一样，先停下来了，这个没动' })
            done += 1
          }
          // 刚提交的可能还没显示出来，过一小时还没有才算没通过
          else if (detail.state === 'review' || deps.now() - (row.submittedAt || row.updatedAt) < 3600_000) waiting += 1
          else {
            storeProductsRepo.patch(rowId(row), { revision: detail.state === 'draft' ? 'draft' : undefined })
            update(row, { status: 'failed', error: detail.state === 'closed' ? '这个商品现在没在售，到商家后台看原因' : '平台没有采用这次修改，到商家后台看原因' })
          }
        }
      })
    } catch (error) {
      // 中途读不下去（比如要拖滑块）：已经查过的结果保留，没查到的算还在审核
      waiting += mine.length - checked
      if (/NEEDS_VERIFY/.test(String((error as Error)?.message))) verify.push({ shopKey, name: shop.name })
      else errors.push(`${shop.name}：${reasonOf(error)}`)
    }
  }
  const swaps = await deps.checkSwaps().catch((error) => { errors.push(reasonOf(error)); return { done: 0, waiting: 0 } })
  return { done: done + swaps.done, waiting: waiting + swaps.waiting, errors: [...new Set(errors)], verify }
}

/** 软件开着就自动查审核结果：打开 3 分钟后查一次，之后每 30 分钟一次，没有审核中的就不查 */
let autoTimer: ReturnType<typeof setTimeout> | null = null
function scheduleAutoCheck(delay = 3 * 60_000) {
  if (autoTimer || process.env.VG_E2E === '1') return
  autoTimer = setTimeout(async () => {
    autoTimer = null
    try { if (automationAllowed() && repo.byStatus(['review']).length) await storeEditsService.check() } catch (error) { console.warn('[store-edits] auto check failed', error) }
    scheduleAutoCheck(30 * 60_000)
  }, delay)
  autoTimer.unref?.()
}

/** 排进队列，马上开始做 */
function start(rows: StoreEdit[]) {
  if (!rows.length) throw new Error('没有要改的')
  repo.save(rows)
  kick()
  return { batchId: rows[0].batchId, count: rows.length }
}

/** 复制出来的是新商品，不在本机表里，不算「正在改」 */
const busyProducts = () => new Set(repo.byStatus(['queued', 'running']).filter((row) => row.kind !== 'copy').map(rowId))

/** 几千个商品分段读，中间让一下界面 */
async function eachProduct(ids: string[] | undefined, work: (product: StoreProductRow) => void) {
  const unique = [...new Set((ids || []).map(String))]
  for (let at = 0; at < unique.length; at += 500) {
    for (const product of storeProductsRepo.get(unique.slice(at, at + 500))) work(product)
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

const sameMarket = (a: SiShop, b: SiShop) => a.region === b.region && platformOf(a) === platformOf(b)

const planRow = (product: StoreProductRow, shopName: string): ChangePlanRow => ({
  id: product.id, title: product.title, code: product.codes[0] || '', thumb: product.image?.thumb || '', shopKey: product.shopKey, shopName, currency: product.currency || 'VND',
  skus: product.skus.map((sku) => ({ skuId: sku.skuId, name: sku.name, price: sku.price, stock: sku.stock, promo: sku.promo })), sold: product.sold,
})
const newRow = (row: ChangePlanRow, batchId: string, now: number) => ({
  id: randomUUID(), batchId, platform: row.id.slice(0, row.id.indexOf(':')) as StoreEdit['platform'], shopKey: row.shopKey, productId: row.id.slice(row.id.lastIndexOf(':') + 1),
  title: row.title, thumb: row.thumb, status: 'queued' as const, createdAt: now, updatedAt: now,
})

const infoRestorable = (row: InfoEdit) => row.overwrite && Boolean(row.before) && !missingInfo(row.before!).length && !sameInfo(row.before!, row.values)
/** 复制出来的是新商品，没有「原来的」可以恢复；恢复回来的不给一键再删 */
const restorable = (row: StoreEdit) => (row.status === 'done' || row.status === 'review') && row.kind !== 'copy' && !(row.kind === 'remove' && row.to === 'back') && !((row.kind === 'title' || row.kind === 'detail') && row.status === 'review') && (!isInfoEdit(row) || infoRestorable(row))
/** 改回去要做的修改 */
function undo(row: StoreEdit): StoreEdit {
  if (isInfoEdit(row)) return { ...row, overwrite: true, values: row.before as InfoValues, before: undefined }
  if (row.kind === 'title') return { ...row, title: row.to, from: row.to, to: row.from }
  if (row.kind === 'detail') return { ...row, from: row.to, to: row.from }
  if (row.kind === 'price') return { ...row, skus: row.skus.map((sku) => ({ ...sku, from: sku.to, to: sku.from })) }
  // 库存按当时加减了多少倒回去：期间卖出的不会又加回来
  if (row.kind === 'stock') return { ...row, skus: row.skus.map((sku) => ({ ...sku, from: sku.to, to: sku.from, by: sku.from - sku.to })) }
  if (row.kind === 'remove') return { ...row, to: 'back' as const }
  if (row.kind === 'shelf') return { ...row, to: row.to === 'live' ? ('off' as const) : ('live' as const) }
  return row
}
