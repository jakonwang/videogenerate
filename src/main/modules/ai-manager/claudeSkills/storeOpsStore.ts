/**
 * 改真实店铺：改价、改库存、上下架、改标题、改详情，和改回去；同步店铺。
 * 都走「店铺商品」现有的批量修改：动手前再读一次店里的，和写的旧值对不上就不做，提交后读回来核对，操作记录里也有。
 */
import { BIG_DROP, cleanPrice, editKindOf, isSkuEdit, STOCK_LIMIT, type ChangeKind, type ChangeSkip, type StoreEdit } from '../../../../shared/storeEdits'
import { sameDetail, readDetailText } from '../../../../shared/storeDetails'
import type { StoreProductRow } from '../../../../shared/storeProducts'
import type { SiSyncStage } from '../../../../shared/sellerInventory'
import { cleanTitle, losesCode, titleProblem } from '../../../../shared/storeTitles'
import type { ClaudeDoResult } from '../claudeDo'
import { deps, list, needsYou, problem, shopOf, text } from './storeOpsDeps'
import type { ClaudeSkill, ClaudeSkillContext } from './types'

/** 一次最多改几个商品 */
export const STORE_EDIT_MAX = 10
/** 改价最多上下这么多，和 24 小时前比：分几次改也绕不过去 */
export const STORE_PRICE_LIMIT = BIG_DROP
const DAY = 86_400_000
/** 等软件改完；claudeDo 自己最多等 45 分钟 */
const WAIT = 30 * 60_000
const KINDS = ['price', 'stock', 'shelf', 'title', 'detail'] as const
type Kind = (typeof KINDS)[number]
type SkuWant = { skuId: string; from: number; to: number }
type Ready = { row: StoreProductRow; kind: Kind; skus: SkuWant[]; from: string; to: string }

const SKIP: Record<ChangeSkip, string> = {
  isDraft: '还是草稿', notLive: '没在卖', notOff: '不是已下架的', live: '已经在卖了', review: '有修改正在审核', draft: '商家后台有一份没提交的修改',
  unknown: '状态还不知道，先同步店铺', platform: '这个平台不能改', busy: '正在改，等它做完', noPrice: '规格没读全，先同步店铺', info: '缺必填资料，先补资料', tooMany: '太多了',
}
const kindsOf = (edit: any) => KINDS.filter((kind) => edit?.[kind] !== undefined)
const planKind = (item: Ready): ChangeKind => (item.kind === 'shelf' ? item.to as 'live' | 'off' : item.kind)
/** Number(null)、Number('') 是 0：没写的数不能当成 0 */
const amount = (value: unknown) => (typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN)

function checkEdits(command: any) {
  const edits = list(command.edits)
  if (!text(command.shop)) throw new Error('没写是哪家店')
  if (!edits.length) throw new Error('没写要改哪些商品')
  if (edits.length > STORE_EDIT_MAX) throw new Error(`一次最多改 ${STORE_EDIT_MAX} 个商品`)
  const ids = edits.map((edit) => text(edit?.productId, 40))
  if (ids.some((id) => !id)) throw new Error('有商品没写编号 productId')
  if (new Set(ids).size !== ids.length) throw new Error('同一个商品写了两遍，分两条指令改')
  for (const edit of edits) {
    const [kind, more] = kindsOf(edit)
    if (!kind || more) throw new Error(`商品 ${edit.productId} 要写、也只能写一种修改：${KINDS.join('、')}`)
    if (kind === 'price' || kind === 'stock') {
      const skus = list(edit[kind])
      if (!skus.length || skus.some((sku) => !text(sku?.skuId) || !Number.isFinite(amount(sku?.from)) || !Number.isFinite(amount(sku?.to)))) throw new Error(`商品 ${edit.productId} 的每个规格都要写 skuId、现在的数 from、改成 to`)
      if (new Set(skus.map((sku) => text(sku.skuId))).size !== skus.length) throw new Error(`商品 ${edit.productId} 有规格写了两遍`)
    } else if (typeof edit[kind]?.from !== 'string' || typeof edit[kind]?.to !== 'string' || !edit[kind].to.trim()) throw new Error(`商品 ${edit.productId} 要写现在的 from 和改成的 to`)
    if (kind === 'shelf' && !(['live', 'off'].includes(edit.shelf.from) && ['live', 'off'].includes(edit.shelf.to) && edit.shelf.from !== edit.shelf.to)) throw new Error('上下架写 live（在卖）或 off（下架）')
  }
}

/** 规格编号 → 24 小时内第一次改之前的价格。没改成但交上去过的（有 submittedAt）也算：平台可能已经收下了 */
async function dayAgoPrices(shopKey: string) {
  const first = new Map<string, number>()
  const rows = (await deps().recentEdits()).filter((row) => row.kind === 'price' && row.shopKey === shopKey && row.createdAt > deps().now() - DAY && (row.submittedAt || ['queued', 'running', 'done', 'restored'].includes(row.status)))
  for (const row of rows.sort((a, b) => a.createdAt - b.createdAt)) if (isSkuEdit(row)) for (const sku of row.skus) if (!first.has(sku.skuId)) first.set(sku.skuId, sku.from)
  return first
}

/** 和本机的数比一遍；有问题抛中文原因 */
function prepare(edit: any, row: StoreProductRow | undefined, region: string, before: Map<string, number>): Ready {
  if (!row) throw new Error('这家店里没有这个商品，先同步店铺')
  const kind = kindsOf(edit)[0]!
  const words = { from: String(edit[kind].from ?? ''), to: String(edit[kind].to ?? '') }
  if (kind === 'price' || kind === 'stock') {
    const skus = list(edit[kind]).map((want): SkuWant => {
      const sku = row.skus.find((item) => item.skuId === text(want.skuId))
      if (!sku) throw new Error(`没有规格 ${text(want.skuId, 40)}`)
      const name = sku.name || sku.skuId
      const from = amount(want.from)
      const to = amount(want.to)
      const now = kind === 'price' ? sku.price : sku.stock
      if (now !== from) throw new Error(`「${name}」现在是 ${now ?? '还不知道'}，不是 ${from}`)
      if (to === from) throw new Error(`「${name}」改前改后一样`)
      if (kind === 'stock' && (!Number.isInteger(to) || to < 0 || to > STOCK_LIMIT)) throw new Error(`「${name}」库存要填 0 到 ${STOCK_LIMIT} 的整数`)
      if (kind === 'price') {
        if (cleanPrice(to, row.currency) !== to) throw new Error(`「${name}」新价格不对`)
        const base = before.get(sku.skuId) ?? from
        if (Math.abs(to / base - 1) > STORE_PRICE_LIMIT + 1e-9 || Math.abs(to / from - 1) > STORE_PRICE_LIMIT + 1e-9) throw new Error(`「${name}」改得太多：一天最多上下 ${STORE_PRICE_LIMIT * 100}%（按 ${base} 算），要改更多你自己在「店铺商品」改`)
      }
      return { skuId: sku.skuId, from, to }
    })
    return { row, kind, skus, from: '', to: '' }
  }
  if (kind === 'shelf' && row.status !== words.from) throw new Error(`现在不是${words.from === 'live' ? '在卖' : '已下架'}的状态`)
  if (kind === 'title') {
    if (row.title !== words.from) throw new Error('现在的标题和写的不一样')
    const to = cleanTitle(words.to)
    if (to === row.title) throw new Error('标题改前改后一样')
    if (titleProblem(to, region)) throw new Error('标题要 25 到 255 个字符，不能有中文')
    const code = losesCode(row.title, to)
    if (code) throw new Error(`新标题末尾少了款号 ${code}，软件要靠它认款`)
    return { row, kind, skus: [], from: words.from, to }
  }
  if (kind === 'detail' && sameDetail(words.from, words.to)) throw new Error('详情改前改后一样')
  return { row, kind, skus: [], ...words }
}

const refused = (what: string, wrong: string[]): ClaudeDoResult => ({ do: what, status: 'failed', message: `有对不上的，这一条整个没改：${wrong.join('；')}`, detail: { wrong, needsYou: wrong.some(needsYou) || undefined } })

/** 改之前是什么：结果里留着，改回去用 batchId */
function reportRow(row: StoreEdit) {
  const before = isSkuEdit(row) ? row.skus.map(({ skuId, name, from, to }) => ({ skuId, name, from, to }))
    : row.kind === 'title' ? { from: row.from, to: row.to }
      : row.kind === 'detail' ? { from: readDetailText(row.from)?.text || '', to: readDetailText(row.to)?.text || '' }
        : row.kind === 'shelf' ? { from: row.to === 'live' ? 'off' : 'live', to: row.to } : undefined
  return { batchId: row.batchId, productId: row.productId, title: row.title, kind: editKindOf(row), status: row.status, why: row.error ? problem(row.error) : undefined, change: before }
}

const isOff = async (context: ClaudeSkillContext) => (context.stillOn ? !await context.stillOn() : false)

/** 等排上队的都做完，把结果说清楚。交过但没核对上的，不能说没改成 */
async function follow(what: string, batchIds: string[], extra: string[], context: ClaudeSkillContext): Promise<ClaudeDoResult> {
  const read = async () => (await Promise.all(batchIds.map((id) => deps().batch(id)))).flat()
  const deadline = context.now() + WAIT
  let rows = await read()
  let off = false
  while (rows.some((row) => row.status === 'queued' || row.status === 'running') && context.now() < deadline) {
    // 办到一半开关关了：还没动手的不做了
    if (!off && await isOff(context)) { off = true; for (const id of batchIds) await deps().stopBatch(id) }
    await context.wait(3000)
    rows = await read()
  }
  const has = (...statuses: StoreEdit['status'][]) => rows.filter((row) => statuses.includes(row.status)).length
  const done = has('done')
  const review = has('review')
  const waiting = has('queued', 'running')
  const unsure = rows.filter((row) => ['failed', 'stopped'].includes(row.status) && row.submittedAt).length
  const bad = has('failed', 'stopped') - unsure
  const why = [...new Set(rows.flatMap((row) => (row.error && ['failed', 'stopped'].includes(row.status) ? [problem(row.error)] : [])))]
  const notes = [`改好 ${done}/${rows.length} 个`, review ? `${review} 个已交给平台审核，过一会儿用 store_products 看结果` : '', waiting ? `${waiting} 个还在排队，软件会接着做，别再下一次` : '', unsure ? `${unsure} 个交上去了但没核对到结果，先看平台，别重做` : '', bad ? `${bad} 个没改` : '', off ? '开关关掉了，剩下的停了' : '', ...extra, ...why].filter(Boolean)
  return {
    do: what, status: rows.length && done === rows.length && !extra.length ? 'done' : done || review || waiting || unsure ? 'partial' : 'failed',
    message: notes.join('；'), detail: { batchIds, rows: rows.map(reportRow), needsYou: why.some(needsYou) || undefined },
  }
}

async function storeEdit(command: any, context: ClaudeSkillContext): Promise<ClaudeDoResult> {
  const shop = await shopOf(command.shop)
  const edits = list(command.edits)
  const known = new Map((await deps().storeByIds(edits.map((edit) => text(edit.productId, 40)))).filter((row) => row.shopKey === shop.shopKey).map((row) => [row.productId, row]))
  const prices = await dayAgoPrices(shop.shopKey)
  const wrong: string[] = []
  const ready: Ready[] = []
  for (const edit of edits) {
    try { ready.push(prepare(edit, known.get(text(edit.productId, 40)), shop.region, prices)) } catch (error) { wrong.push(`${text(edit.productId, 40)}：${problem(error)}`) }
  }
  for (const item of ready) {
    const plan = await deps().plan([item.row.id], planKind(item))
    if (!plan.ready.length) wrong.push(`${item.row.productId}：${SKIP[Object.keys(plan.skipped)[0] as ChangeSkip] || '现在不能改'}`)
  }
  if (wrong.length) return refused('store_edit', wrong)

  // 价格、标题、上下架软件提交前会自己再核对旧值；库存和详情在这里先读一次真的
  const stock = ready.filter((item) => item.kind === 'stock')
  const detail = ready.filter((item) => item.kind === 'detail')
  const html = new Map<string, string>()
  try {
    if (stock.length) {
      const live = await deps().liveStock(shop.shopKey, stock.map((item) => item.row.productId))
      for (const item of stock) for (const sku of item.skus) {
        const now = live.get(item.row.productId)?.get(sku.skuId)
        if (now !== sku.from) wrong.push(`${item.row.productId}：店里规格 ${sku.skuId} 的库存现在是 ${now ?? '读不到'}，不是 ${sku.from}`)
      }
    }
    if (detail.length && !wrong.length) {
      const live = new Map((await deps().readDetails(detail.map((item) => item.row.id))).map((row) => [row.id, row]))
      for (const item of detail) {
        const now = live.get(item.row.id)
        if (!now || now.error) wrong.push(`${item.row.productId}：${problem(now?.error || '详情没读到')}`)
        else if (!sameDetail(now.text, item.from)) wrong.push(`${item.row.productId}：店里的详情和写的不一样`)
        else html.set(item.row.id, now.html)
      }
    }
  } catch (error) { wrong.push(problem(error)) }
  if (wrong.length) return refused('store_edit', wrong)

  const batchIds: string[] = []
  const failed: string[] = []
  const send = async (items: Ready[], work: (items: Ready[]) => Promise<{ batchId: string }>) => {
    if (!items.length) return
    try {
      if (await isOff(context)) throw new Error('开关关掉了，没做')
      batchIds.push((await work(items)).batchId)
      // 马上记下批次号：中途断了也查得到、改得回去
      await context.update({ do: 'store_edit', status: 'running', message: `正在改 ${ready.length} 个商品`, detail: { batchIds: [...batchIds] } }).catch(() => undefined)
    } catch (error) { failed.push(`${items.map((item) => item.row.productId).join('、')} 没排上：${problem(error)}`) }
  }
  const of = (kind: Kind, to?: string) => ready.filter((item) => item.kind === kind && (!to || item.to === to))
  await send(of('price'), (items) => deps().changeSkus({ kind: 'price', items: items.map((item) => ({ id: item.row.id, skus: item.skus })) }))
  // 库存按加减交：从读到现在又卖掉的几件不会被加回来
  await send(of('stock'), (items) => deps().changeSkus({ kind: 'stock', items: items.map((item) => ({ id: item.row.id, skus: item.skus.map((sku) => ({ ...sku, by: sku.to - sku.from })) })) }))
  for (const to of ['live', 'off'] as const) await send(of('shelf', to), (items) => deps().setShelf({ ids: items.map((item) => item.row.id), to }))
  await send(of('title'), (items) => deps().changeTitles({ items: items.map((item) => ({ id: item.row.id, from: item.from, to: item.to })) }))
  await send(of('detail'), (items) => deps().changeDetails({ items: items.map((item) => ({ id: item.row.id, from: html.get(item.row.id)!, text: item.to })) }))
  return await follow('store_edit', batchIds, failed, context)
}

async function storeUndo(command: any, context: ClaudeSkillContext): Promise<ClaudeDoResult> {
  const batchId = text(command.batchId, 80)
  const productId = text(command.productId, 40) || undefined
  const rows = (await deps().batch(batchId)).filter((row) => !productId || row.productId === productId)
  if (!rows.length) throw new Error('没找到这一批修改')
  if (rows.some((row) => !(KINDS as readonly string[]).includes(editKindOf(row)))) throw new Error('只能改回价格、库存、上下架、标题、详情；别的到「店铺商品 → 操作记录」里恢复')
  if (rows.some((row) => row.status === 'queued' || row.status === 'running')) throw new Error('这一批还在改，等它做完再改回去')
  const able = rows.filter((row) => row.status === 'done' || (row.status === 'review' && row.kind === 'shelf'))
  if (!able.length) throw new Error(rows.some((row) => row.status === 'restored') ? '这一批已经改回去过了' : '这一批没有改成的，不用改回去')
  if (able.length > STORE_EDIT_MAX) throw new Error(`这一批有 ${able.length} 个商品，一次最多改回 ${STORE_EDIT_MAX} 个，写上 productId 一个个来`)
  const old = new Set((await deps().recentEdits()).filter((row) => row.restores === batchId).map((row) => row.batchId))
  if (await isOff(context)) throw new Error('开关关掉了，没做')
  await deps().restore(batchId, productId)
  const made = [...new Set((await deps().recentEdits()).filter((row) => row.restores === batchId && !old.has(row.batchId)).map((row) => row.batchId))]
  if (!made.length) return { do: 'store_undo', status: 'partial', message: '已经交代软件改回去，但没看到记录，先到「店铺商品 → 操作记录」看一眼' }
  await context.update({ do: 'store_undo', status: 'running', message: `正在改回 ${able.length} 个商品`, detail: { batchIds: made } })
  const left = rows.length - able.length
  const result = await follow('store_undo', made, [], context)
  return left ? { ...result, message: `${result.message}；另外 ${left} 个原来就没改成或还在审核，没动` } : result
}

const PARTS: Record<string, SiSyncStage[]> = { products: ['products'], orders: ['orders', 'health', 'shopDaily'], settlements: ['finance'], traffic: ['compass', 'productCard'] }
/** 不含补图片：那一步要一个个读商品详情，容易要拖滑块，软件平时自己慢慢补 */
const ALL_PARTS: SiSyncStage[] = ['account', ...Object.values(PARTS).flat()]

async function syncShops(command: any, context: ClaudeSkillContext): Promise<ClaudeDoResult> {
  const shops = command.shop ? [await shopOf(command.shop)] : await deps().shops()
  if (!shops.length) throw new Error('还没有店铺')
  const parts = list(command.parts)
  const stages = parts.length ? [...new Set(parts.flatMap((part) => PARTS[part]!))] : ALL_PARTS
  await context.update({ do: 'sync_shops', status: 'running', message: `正在同步 ${shops.map((shop) => shop.name).join('、')}` })
  const rows = await Promise.all(shops.map(async (shop) => {
    try {
      const job = await deps().syncShop(shop.shopKey, stages)
      const problems = [...new Set([job.error, ...Object.values(job.stageErrors || {})].filter(Boolean).map(problem))]
      return { shop: shop.name, ok: job.status === 'done', problems }
    } catch (error) { return { shop: shop.name, ok: false, problems: [problem(error)] } }
  }))
  const good = rows.filter((row) => row.ok && !row.problems.length).length
  const bad = rows.filter((row) => !row.ok || row.problems.length)
  return {
    do: 'sync_shops', status: good === rows.length ? 'done' : rows.some((row) => row.ok) ? 'partial' : 'failed',
    message: [`同步好 ${good}/${rows.length} 家店`, ...bad.map((row) => `${row.shop}：${row.problems.join('、') || '没同步完'}`)].join('；'),
    detail: { shops: rows, needsYou: bad.some((row) => row.problems.some(needsYou)) || undefined },
  }
}

export const storeChangeSkills: ClaudeSkill[] = [
  {
    do: 'store_edit', group: 'store', max: STORE_EDIT_MAX, count: (command) => Math.max(1, list(command.edits).length), check: checkEdits, run: storeEdit,
    about: `改真实店铺，一次最多 ${STORE_EDIT_MAX} 个商品，每个商品一种修改：price / stock（按 skuId 写现在的 from 和改成的 to）、shelf（live 在卖、off 下架）、title、detail（from 用 store_products 的 details:true 读到的原文）。旧值对不上就整条不做；price 改的是原价，不是活动价，新价不能低于正在做的活动价；改价一天最多上下 ${STORE_PRICE_LIMIT * 100}%；标题和详情要等平台审核。结果里有 batchIds，可以改回去`,
    example: { do: 'store_edit', shop: 'LUMÉE JEWELRY', edits: [{ productId: '1731234567890123456', price: [{ skuId: '1731234567890199999', from: 99000, to: 89000 }] }, { productId: '1731234567890123457', shelf: { from: 'live', to: 'off' } }] },
  },
  {
    do: 'store_undo', group: 'store', max: 5, run: storeUndo, check: (command) => { if (!text(command.batchId)) throw new Error('没写要改回哪一批（batchId）') },
    about: '把 store_edit 改过的一批改回去，写结果里的 batchId；只改回一个商品就加 productId。店里的又被别人改过就不动', example: { do: 'store_undo', batchId: 'store_edit 结果里的 batchIds 之一' },
  },
  {
    do: 'sync_shops', group: 'store', max: 2, run: syncShops,
    check: (command) => { if (command.parts !== undefined && (!Array.isArray(command.parts) || command.parts.some((part: unknown) => !Object.hasOwn(PARTS, String(part))))) throw new Error(`parts 只能写 ${Object.keys(PARTS).join('、')}`) },
    about: '从商家后台读最新的商品库存、订单、结算单（只读店铺，存到本机）。不写 shop 就是全部店；parts 可只选 products、orders、settlements、traffic', example: { do: 'sync_shops', shop: 'LUMÉE JEWELRY', parts: ['products', 'orders'] },
  },
]
