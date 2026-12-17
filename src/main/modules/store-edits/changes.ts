/**
 * 改标题、改详情、改价格、改库存、上下架、复制到别的店、删除和恢复：每种修改怎么做一个商品。
 * 排队、限速、重试、停下在 service.ts；怎么提交在平台插头里。
 * 共同的规矩：先读店里现在的样子，和要改的对得上才提交；提交后再读一次核对。
 */
import { readDetailText, refreshDetailImages, sameDetail } from '../../../shared/storeDetails'
import type { CopyEdit, DetailEdit, RemoveEdit, ShelfEdit, SkuEdit, StoreEdit, TitleEdit } from '../../../shared/storeEdits'
import type { PlatformContext, PlatformDetail, PlatformPlace, ShopPlatformAdapter } from '../shop-platforms/types'
import { storeProductsRepo } from '../store-products/repo'

const text = (value: unknown) => String(value ?? '').trim()
const own = (message: string) => Object.assign(new Error(message), { own: true })
export const isLogin = (error: unknown) => /LOGIN_REQUIRED|登录过期/.test(text((error as Error)?.message))
/** 登录过期、要拖滑块：整个店都做不了，后面的不用再试 */
export const stopsShop = (error: unknown) => isLogin(error) || /NEEDS_VERIFY/.test(text((error as Error)?.message))
/** 没等到回答：平台可能收下了，也可能没有 */
export const noAnswer = (error: unknown) => /SELLER_API_HTTP_(0|-1|5\d\d)$/.test(text((error as Error)?.message))

export type ChangeRun = {
  adapter: ShopPlatformAdapter
  context: PlatformContext
  now: () => number
  sleep: (ms: number) => Promise<void>
  update: <T extends StoreEdit>(row: T, patch: Partial<T>) => T
  /** 本机商品表里的编号 */
  productKey: string
  /** 复制时读原来那个店的商品 */
  readSource: (source: CopyEdit['source']) => Promise<PlatformDetail>
}

const BUSY: Partial<Record<PlatformDetail['state'], string>> = {
  review: '这个商品有修改正在审核，等审核完再改',
  draft: '这个商品在商家后台有一份没提交的修改，先到后台草稿里提交或删掉，再来改',
  closed: '这个商品没在售，不能改',
}

/** 平台存好后，有时要过几秒才读得到新的 */
async function readUntil(run: ChangeRun, read: () => Promise<PlatformDetail>, ready: (detail: PlatformDetail) => boolean) {
  let last: PlatformDetail | undefined
  for (let at = 0; at < 4; at += 1) {
    if (at) await run.sleep(1_500)
    try {
      last = await read()
    } catch (error) {
      if (stopsShop(error)) throw error
      continue
    }
    if (ready(last)) return last
  }
  // 列表可能更新得慢：下结论前读一次整份的
  return last?.brief ? await run.adapter.readDetail(run.context, last.productId) : last
}

/** 提交；没等到回答的先不算失败，交给后面核对 */
async function submit(work: () => Promise<void>) {
  try {
    await work()
    return undefined
  } catch (error) {
    if (!noAnswer(error)) throw error
    return error as Error
  }
}

export async function changeSkus(row: SkuEdit, run: ChangeRun) {
  const { adapter, context, update } = run
  const isPrice = row.kind === 'price'
  const read = () => (isPrice ? adapter.readBrief(context, row.productId) : adapter.readDetail(context, row.productId))
  const detail = await read()
  if (detail.state !== 'ready') throw own(BUSY[detail.state]!)
  const live = new Map(detail.skus.map((sku) => [sku.skuId, sku]))
  if (row.skus.some((sku) => !live.has(sku.skuId))) throw own('这个商品的规格变过了，先在「店铺商品」点一次「更新」，再重新改')
  const valueOf = (from: PlatformDetail, skuId: string) => {
    const sku = from.skus.find((item) => item.skuId === skuId)
    return isPrice ? sku?.price : sku?.stock
  }
  const settle = (from: PlatformDetail, skus: SkuEdit['skus']) => {
    storeProductsRepo.patchSkus(run.productKey, from.skus)
    update(row, { status: 'done', skus })
  }

  let skus = row.skus
  if (isPrice) {
    if (skus.every((sku) => valueOf(detail, sku.skuId) === sku.to)) return settle(detail, skus)
    if (skus.some((sku) => ![sku.from, sku.to].includes(valueOf(detail, sku.skuId) as number))) throw own('店里的价格和预览时不一样了，没有改。先在「店铺商品」点一次「更新」，再重新改')
    const low = skus.find((sku) => { const promo = live.get(sku.skuId)!.promo; return promo !== undefined && sku.to <= promo })
    if (low) throw own(`新价格不高于正在做的活动价（${live.get(low.skuId)!.promo!.toLocaleString('vi-VN')}），没有改。先到商家后台改活动或结束活动`)
  } else {
    // 上次提交后软件关了：库存已经不是提交前的数，说明平台收下了，不能再加减一次
    if (row.submittedAt && skus.some((sku) => sku.from !== sku.to && valueOf(detail, sku.skuId) !== sku.from)) return settle(detail, skus)
    skus = skus.map((sku) => {
      const from = valueOf(detail, sku.skuId)!
      return { ...sku, from, to: sku.by === undefined ? sku.to : Math.max(0, from + sku.by) }
    })
  }
  const changes = skus.filter((sku) => valueOf(detail, sku.skuId) !== sku.to).map((sku) => ({ skuId: sku.skuId, value: isPrice ? sku.to : sku.to - sku.from }))
  if (!changes.length) return settle(detail, skus)

  const current = update(row, { skus, submittedAt: run.now() })
  let failure: Error | undefined
  try {
    failure = await submit(() => adapter.saveSkus(context, detail, row.kind, changes))
  } catch (error) {
    update(current, { submittedAt: undefined })
    throw error
  }
  // 库存期间可能又卖出几件：只要动过就算收下了
  const applied = (after: PlatformDetail) => changes.every((change) => (isPrice ? valueOf(after, change.skuId) === change.value : valueOf(after, change.skuId) !== live.get(change.skuId)!.stock))
  const after = await readUntil(run, read, applied)
  if (after && Boolean(after.brief) === Boolean(detail.brief) && (isPrice ? after.core !== detail.core : after.guard !== detail.guard)) {
    throw Object.assign(new Error(`${isPrice ? '价格' : '库存'}已提交，但这个商品的标题、${isPrice ? '' : '价格、'}规格、图片或其他资料和提交前不一样了，请马上到商家后台看一眼`), { stop: true })
  }
  if (after && applied(after)) return settle(after, skus)
  if (failure) {
    if (after) update(current, { submittedAt: undefined })
    throw failure
  }
  throw new Error(`平台说${isPrice ? '价格' : '库存'}改好了，但读回来还是原来的，到商家后台看一眼`)
}

export async function changeTitle(row: TitleEdit, run: ChangeRun) {
  const { adapter, context, update } = run
  // 标题、状态列表里都有，不用读容易触发滑块的整份商品；审核期间列表里还是原来的标题
  const read = () => adapter.readBrief(context, row.productId, true)
  const detail = await read()
  const settle = () => {
    storeProductsRepo.patch(run.productKey, { title: row.to, revision: undefined })
    update(row, { status: 'done' })
  }
  if (detail.state === 'ready' && detail.title === row.to) return settle()
  // 上次提交后软件关了：它正在审核的就是我们那一份
  if (detail.state === 'review' && row.submittedAt) return void update(row, { status: 'review' })
  if (detail.state !== 'ready') throw own(BUSY[detail.state]!)
  if (detail.title !== row.from) throw own('店里的标题和预览时不一样了，没有改。先在「店铺商品」点一次「更新」，再重新改')

  const current = update(row, { submittedAt: run.now() })
  let failure: Error | undefined
  try {
    failure = await submit(() => adapter.saveTitle(context, detail, row.to))
  } catch (error) {
    update(current, { submittedAt: undefined })
    throw error
  }
  const after = await readUntil(run, read, (now) => now.state !== 'ready' || now.title === row.to)
  if (after?.state === 'draft') throw own('平台把这次修改存成了草稿，没有提交审核。到商家后台的草稿里看看缺什么')
  if (after?.state === 'ready' && after.title === row.to) return settle()
  if (failure && after?.state !== 'review') {
    if (after) update(current, { submittedAt: undefined })
    throw failure
  }
  // 平台已经说收下了：审核状态常常晚一会儿才显示，之后「看审核结果」再核对
  storeProductsRepo.patch(run.productKey, { revision: 'review' })
  update(current, { status: 'review' })
}

/** 店里的详情是不是这一份：比文字和图片张数，图片地址每次读都不一样 */
export function hasDetail(html: string, wanted: string) {
  const now = readDetailText(html)
  const want = readDetailText(wanted)
  return Boolean(now && want && now.images.length === want.images.length && sameDetail(now.text, want.text))
}
export async function changeDetail(row: DetailEdit, run: ChangeRun) {
  const { adapter, context, update } = run
  const detail = await adapter.readDetail(context, row.productId)
  if (detail.state === 'ready' && hasDetail(detail.description, row.to)) return void update(row, { status: 'done' })
  // 上次提交后软件关了：它正在审核的就是我们那一份
  if (detail.state === 'review' && row.submittedAt) return void update(row, { status: 'review' })
  if (detail.state !== 'ready') throw own(BUSY[detail.state]!)
  const images = readDetailText(detail.description)?.images
  const html = images && hasDetail(detail.description, row.from) ? refreshDetailImages(row.to, images) : null
  if (html === null) throw own('店里的详情和预览时不一样了，没有改。重新打开「改详情」再改一次')

  const current = update(row, { submittedAt: run.now() })
  let failure: Error | undefined
  try {
    failure = await submit(() => adapter.saveDescription(context, detail, html))
  } catch (error) {
    update(current, { submittedAt: undefined })
    throw error
  }
  await run.sleep(1_500)
  const brief = await adapter.readBrief(context, row.productId, true).catch((error) => {
    if (stopsShop(error)) throw error
    return undefined
  })
  if (brief?.state === 'draft') throw own('平台把这次修改存成了草稿，没有提交审核。到商家后台的草稿里看看缺什么')
  if (brief?.state !== 'review') {
    // 列表里没有详情，要读整份才知道换上没有
    const after = await adapter.readDetail(context, row.productId).catch((error) => {
      if (stopsShop(error)) throw error
      return undefined
    })
    if (after && after.rest !== detail.rest) throw Object.assign(new Error('详情已提交，但这个商品的标题、价格、规格、图片或其他资料和提交前不一样了，请马上到商家后台看一眼'), { stop: true })
    if (after?.state === 'ready' && hasDetail(after.description, row.to)) return void update(current, { status: 'done' })
    if (failure && after?.state !== 'review') {
      if (after) update(current, { submittedAt: undefined })
      throw failure
    }
  }
  storeProductsRepo.patch(run.productKey, { revision: 'review' })
  update(current, { status: 'review' })
}

export async function changeShelf(row: ShelfEdit, run: ChangeRun) {
  const { adapter, context, update } = run
  const what = row.to === 'live' ? '上架' : '下架'
  const read = () => adapter.readBrief(context, row.productId, true)
  const detail = await read()
  const settle = (status: ShelfEdit['status'], now: PlatformDetail) => {
    storeProductsRepo.patch(run.productKey, { status: now.status })
    update(row, { status })
  }
  if (detail.status === row.to) return settle('done', detail)
  if (detail.status === 'review' && row.submittedAt) return settle('review', detail)
  if (detail.status !== (row.to === 'live' ? 'off' : 'live')) throw own(row.to === 'live' ? '这个商品不是已下架的状态，不能上架' : '这个商品没在售，不用下架')
  const current = update(row, { submittedAt: run.now() })
  const failure = await submit(() => adapter.setShelf(context, row.productId, row.to)).catch((error) => {
    update(current, { submittedAt: undefined })
    throw error
  })
  const after = await readUntil(run, read, (now) => now.status === row.to || now.status === 'review')
  if (after?.status === row.to) return settle('done', after)
  if (after?.status === 'review') return settle('review', after)
  if (failure) throw failure
  throw new Error(`平台说${what}了，但读回来状态没变，到商家后台看一眼`)
}

export async function removeProduct(row: RemoveEdit, run: ChangeRun) {
  const { adapter, context, update } = run
  const gone = row.to === 'gone'
  const what = gone ? '删除' : '恢复'
  const reached = (found?: PlatformPlace) => Boolean(found && (found.place === 'gone') === gone)
  const settle = (found?: PlatformPlace) => {
    if (gone) storeProductsRepo.drop(run.productKey)
    else if (found?.product) storeProductsRepo.add(row.platform, row.shopKey, found.product, run.now())
    update(row, { status: 'done' })
  }
  const now = await adapter.readPlace(context, row.productId)
  if (!now) throw own(gone ? '店铺里找不到这个商品了' : '「已删除」里找不到这个商品了，平台可能已经彻底清掉')
  if (reached(now)) return settle(now)
  if (gone && now.place !== 'live' && now.place !== 'off') throw own('这个商品在审核或有别的情况，没有删。等审核完再删，或者到商家后台处理')

  const current = update(row, { submittedAt: run.now() })
  const failure = await submit(() => adapter.setRemoved(context, row.productId, row.to)).catch((error) => {
    update(current, { submittedAt: undefined })
    throw error
  })
  // 真实试过：删除、恢复后平台要 8～10 秒才显示出来
  for (let at = 0; at < 12; at += 1) {
    await run.sleep(2_000)
    const after = await adapter.readPlace(context, row.productId).catch((error) => {
      if (stopsShop(error)) throw error
      return undefined
    })
    if (reached(after)) return settle(after)
  }
  throw failure || new Error(`平台说${what}了，但读回来状态没变，到商家后台看一眼`)
}

export async function copyProduct(row: CopyEdit, run: ChangeRun) {
  const { adapter, context, update } = run
  // 上次提交了没等到结果：已经在审核或在售就不再提交
  if (row.productId && row.mode === 'live') {
    const made = await adapter.readDetail(context, row.productId).catch((error) => {
      if (stopsShop(error)) throw error
      return undefined
    })
    if (made && (made.state === 'ready' || made.status === 'review')) {
      update(row, { status: made.state === 'ready' ? 'done' : 'review' })
      return
    }
  }
  const source = await run.readSource(row.source)
  if (source.state === 'review' || source.state === 'draft') throw own('原来的商品有修改还没完成，等它审核完或处理掉草稿再复制')
  let current = update(row, { submittedAt: run.now() })
  const { productId, left } = await adapter.createCopy(context, source, {
    mode: row.mode,
    stock: row.stock,
    rule: row.rule,
    code: row.codes.length === 1 ? row.codes[0] : '',
    productId: row.productId || undefined,
    onSaved: (id) => { current = update(current, { productId: id }) },
  })
  update(current, { productId, status: row.mode === 'live' ? 'review' : 'done', error: left.length ? `没有带过去：${left.join('、')}，需要的话到商家后台补` : undefined })
}
