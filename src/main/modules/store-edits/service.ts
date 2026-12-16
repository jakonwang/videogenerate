/**
 * 批量改店铺商品（主进程）：补资料的后台队列、操作记录、换图前后对比。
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
  countStatuses,
  EDIT_MAX,
  effectWindows,
  INFO_KEYS,
  INFO_MAX_LENGTH,
  judgeEffect,
  mergeEffects,
  missingInfo,
  sameInfo,
  type EditBatch,
  type EditRecordRow,
  type ImageEffect,
  type InfoChoices,
  type InfoEdit,
  type InfoKey,
  type InfoPartial,
  type InfoPlan,
  type InfoSkip,
  type InfoValues,
} from '../../../shared/storeEdits'
import { shopPlatform, type PlatformContext } from '../shop-platforms'
import { withShopLock } from '../shop-platforms/shopLock'
import { storeProductsRepo } from '../store-products/repo'
import { storeEditsRepo as repo } from './repo'

type Deps = {
  now: () => number
  sleep: (ms: number) => Promise<void>
  shops: () => Promise<SiShop[]>
  session: <T>(shop: SiShop, paths: readonly string[], work: (session: PlatformContext['session']) => Promise<T>) => Promise<T>
  swaps: () => Promise<BrandSwapRecord[]>
  restoreSwap: (input: { shopKey: string; productId: string }) => Promise<unknown>
  checkSwaps: () => Promise<{ done: number; waiting: number }>
}
const brand = async () => (await import('../brand-templates/service')).brandTemplatesService
const defaultDeps: Deps = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  shops: async () => (await import('../seller-inventory/service')).sellerInventoryService.listShops(),
  session: async (shop, paths, work) => (await import('../listing-drafts/publisher')).withSession(shop, work, paths),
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
  return /^SELLER_|^\w+: code=/.test(message) ? '商家后台没有响应，稍后再试' : message || '没改成'
}
const isLogin = (error: unknown) => /LOGIN_REQUIRED|登录过期/.test(text((error as Error)?.message))
const own = (message: string) => Object.assign(new Error(message), { own: true })

const contextOf = (shop: SiShop, session: PlatformContext['session']): PlatformContext => ({
  shop: { shopKey: shop.shopKey, region: shop.region, timezone: shop.timezone, sellerId: shop.state?.sellerId },
  session,
  now: deps.now(),
})

/* ------------------------------------------------------------------ 补资料队列 */

const update = (row: InfoEdit, patch: Partial<InfoEdit>) => {
  const next = { ...row, error: undefined, ...patch, updatedAt: deps.now() }
  repo.save([next])
  return next
}
const rowId = (row: Pick<InfoEdit, 'platform' | 'shopKey' | 'productId'>) => storeProductId(row.platform, row.shopKey, row.productId)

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
    if (isLogin(error)) throw error
    failure = error
  }
  if (failure && !/SELLER_API_HTTP_(0|-1|5\d\d)$/.test(text((failure as Error).message))) {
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

const busyShops = new Map<string, Promise<void>>()

async function runShop(shopKey: string) {
  for (;;) {
    const waiting = repo.byStatus(['queued', 'running']).filter((row) => row.shopKey === shopKey)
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
          if (!first) await deps.sleep(4_000 + Math.random() * 4_000)
          first = false
          if (repo.get(id)?.status === 'stopped') continue
          const running = update(row, { status: 'running' })
          try {
            await withShopLock(shopKey, () => fillOne(running, contextOf(shop, session)))
            misses = 0
          } catch (error) {
            if (isLogin(error)) { update(repo.get(id)!, { status: 'queued' }); throw error }
            console.warn('[store-edits] 补资料没成功', row.productId, text((error as Error)?.message), text((error as { detail?: string })?.detail))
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
  for (const shopKey of new Set(repo.byStatus(['queued', 'running']).map((row) => row.shopKey))) {
    if (busyShops.has(shopKey)) continue
    const work = runShop(shopKey)
      .catch((error) => console.error('[store-edits] 队列出错', error))
      .finally(() => {
        busyShops.delete(shopKey)
        // 收尾的一瞬间又加了新的
        if (repo.byStatus(['queued']).some((row) => row.shopKey === shopKey)) kick()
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
const CHOICES_MS = 30 * 60_000
const RECENT = 60

export const storeEditsService = {
  /** 选中的商品里哪些能补、哪些跳过；只看本机，马上出结果 */
  async planInfo(input: { ids: string[]; overwrite?: boolean }): Promise<InfoPlan> {
    const names = new Map((await deps.shops()).map((shop) => [shop.shopKey, shop.name]))
    const busy = new Set(repo.byStatus(['queued', 'running']).map(rowId))
    const plan: InfoPlan = { ready: [], skipped: {}, tried: repo.everDone() }
    const skip = (reason: InfoSkip, count = 1) => { plan.skipped[reason] = (plan.skipped[reason] || 0) + count }
    const ids = [...new Set((input?.ids || []).map(String))]
    for (let at = 0; at < ids.length; at += 500) {
      for (const product of storeProductsRepo.get(ids.slice(at, at + 500))) {
        if (!names.has(product.shopKey) || !SHOP_PLATFORMS[product.platform]?.capabilities.fillInfo) skip('platform')
        else if (busy.has(product.id)) skip('busy')
        else if (product.status !== 'live') skip('notLive')
        else if (product.revision) skip(product.revision)
        else if (!product.missing) skip('unknown')
        else if (!product.missing.length && !input.overwrite) skip('complete')
        else if (plan.ready.length >= EDIT_MAX) skip('tooMany')
        else plan.ready.push({ id: product.id, title: product.title, thumb: product.image?.thumb || '', shopKey: product.shopKey, shopName: names.get(product.shopKey)!, missing: product.missing as InfoKey[] })
      }
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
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

  /** 停下：排队的不做了；正在改的那一个会做完 */
  stop(batchId: string) {
    const rows = repo.batch(String(batchId)).filter((row) => row.status === 'queued')
    for (const row of rows) update(row, { status: 'stopped' })
    return { count: rows.length }
  },

  /** 没改成的、停下来的重新排队 */
  retry(batchId: string) {
    const rows = repo.batch(String(batchId)).filter((row) => row.status === 'failed' || row.status === 'stopped')
    for (const row of rows) update(row, { status: 'queued' })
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
        kind: 'info',
        at: rows[0].createdAt,
        restores: Boolean(rows[0].restores),
        // 平台不许把必填资料清空：原来就有、被改掉的才能改回去
        canRestore: rows.some(restorable),
        rows: rows.map((row): EditRecordRow => ({ id: rowId(row), productId: row.productId, shopKey: row.shopKey, shopName: nameOf(row.shopKey), title: row.title, thumb: row.thumb, status: row.status, at: row.updatedAt, error: row.error, before: row.before, values: row.values })),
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
      repo.save(rows.map((row) => ({ ...row, id: randomUUID(), batchId, status: 'queued' as const, overwrite: true, values: row.before as InfoValues, before: undefined, error: undefined, submittedAt: undefined, restores: row.batchId, createdAt: now, updatedAt: now })))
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
        if (isLogin(error)) break
      }
    }
    return { done: targets.length - failed.length, failed }
  },

  /** 看审核结果 */
  async check() {
    let done = 0
    let waiting = 0
    const errors: string[] = []
    const rows = repo.byStatus(['review'])
    const shops = await deps.shops()
    for (const shopKey of new Set(rows.map((row) => row.shopKey))) {
      const shop = shops.find((item) => item.shopKey === shopKey)
      if (!shop) continue
      const mine = rows.filter((row) => row.shopKey === shopKey)
      const adapter = shopPlatform(mine[0].platform)
      try {
        await deps.session(shop, adapter.editPaths, async (session) => {
          for (const row of mine) {
            const detail = await adapter.readDetail(contextOf(shop, session), row.productId)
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
        waiting += mine.length
        errors.push(`${shop.name}：${reasonOf(error)}`)
      }
    }
    const swaps = await deps.checkSwaps().catch((error) => { errors.push(reasonOf(error)); return { done: 0, waiting: 0 } })
    return { done: done + swaps.done, waiting: waiting + swaps.waiting, errors: [...new Set(errors)] }
  },

  /** 软件重新打开：没做完的接着做 */
  resume() {
    kick()
  },
  async idle() {
    while (busyShops.size) await Promise.all(busyShops.values())
  },

  /* ---- 给云同步用 ---- */
  syncExport() {
    return [...repo.batchTimes()].map(([id, { at, busy }]) => ({ id, updatedAt: at, busy, rows: () => repo.batch(id) }))
  },
  syncApply(rows: InfoEdit[]) {
    if (Array.isArray(rows) && rows.length) repo.save(rows.filter((row) => row?.id && row.batchId && row.productId && !['queued', 'running'].includes(row.status)))
  },
}

const restorable = (row: InfoEdit) => (row.status === 'done' || row.status === 'review') && row.overwrite && Boolean(row.before) && !missingInfo(row.before!).length && !sameInfo(row.before!, row.values)

