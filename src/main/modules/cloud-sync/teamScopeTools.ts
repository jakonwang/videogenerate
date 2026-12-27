import { PROFIT_WORDS } from '../../../shared/cloud/teamScope'
import { NO_SHOP, PICK_SHOP, REFUSED_SHOP, refuse, walk, type ScopeContext } from './teamScopeData'

/** 合并、过滤、去利润用的小工具：不认识具体功能，具体规则在 teamScopeMethods.ts */
type Any = any // 各模块的返回形状都不一样，这里按 JSON 处理
export type Invoke = (...args: unknown[]) => Promise<Any>
export type Each = {
  at: string
  /** 投放认的是 storeId，别的都是 shopKey */
  ads?: boolean
  /** 分页的：每家店都从第 1 页取够；rows = 行放在哪个字段，max = 一次最多几行 */
  pages?: { rows: (args: Any[]) => string; max: number }
  merge: (results: Any[], args: Any[], ctx: ScopeContext, keys: string[]) => Any
}
export type Spec = {
  /** 任何成员都要先改的参数（不管限不限店铺） */
  member?: (args: Any[]) => Any[]
  /** 限定店铺的成员怎么处理；没有 = 还没接好，不能登记 */
  shop?: {
    args?: (ctx: ScopeContext, args: Any[]) => Any[] | void | Promise<Any[] | void>
    /** 没选店时按每家店各查一次再合并 */
    each?: Each
    /** 没选店、又管着几家店时，直接按他的店重新算（合计不是相加就对的） */
    manyAt?: string
    many?: (ctx: ScopeContext, args: Any[], invoke: Invoke) => Promise<Any>
    result?: (ctx: ScopeContext, result: Any, args: Any[]) => Any
  }
  /** 看不到利润的成员：把成本、利润去掉。same = 核对过，本来就没有 */
  profit?: (result: Any, args: Any[], ctx: ScopeContext) => Any
  /** 看不到利润的成员也不能填成本 */
  profitArgs?: (args: Any[], ctx: ScopeContext) => Any[] | void | Promise<Any[] | void>
  /** 看不到利润的成员搜索：原来会搜到写着保本线的文字，换成只搜这几样 */
  profitSearch?: { text: (row: Any, campaignName: string) => string; summary: (rows: Any[]) => Any }
  /** 任何成员都不该看到的（密钥、云手机编号）；店主原样 */
  clean?: (result: Any) => Any
}
export const same = <T>(value: T) => value

/* ------------------------------------------------------------------ 参数 */
/** 路径写法：'0' = 第一个参数，'0.shopId' = 第一个参数里的 shopId */
export const at = (args: Any[], path: string): Any => path.split('.').reduce((value: Any, key) => value?.[key], args as Any)
export function put(args: Any[], path: string, value: unknown): Any[] {
  const [first, ...rest] = path.split('.')
  const next = [...args]
  while (next.length <= Number(first)) next.push(undefined)
  const set = (target: Any, keys: string[]): Any => (keys.length ? { ...(target || {}), [keys[0]!]: set(target?.[keys[0]!], keys.slice(1)) } : value)
  next[Number(first)] = set(next[Number(first)], rest)
  return next
}
const none = (value: unknown) => value === undefined || value === null || value === '' || value === 'all'

/** 必须是他的店；没写时只有一家就用那家 */
export const oneShop = (path: string) => (ctx: ScopeContext, args: Any[]) => {
  const value = at(args, path)
  if (!none(value)) return ctx.canShop(value) ? args : refuse(REFUSED_SHOP)
  if (ctx.keys.length === 1) return put(args, path, ctx.keys[0])
  return refuse(ctx.keys.length ? PICK_SHOP : NO_SHOP)
}
export const noShop = none

/* ------------------------------------------------------------------ 合并 */
const isRecord = (value: unknown): value is Record<string, Any> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
/** 数字相加、列表接起来、对象逐项合并；文字和开关取第一个有的。比率要另外重算 */
export function sum(values: Any[]): Any {
  const list = values.filter((value) => value !== undefined && value !== null)
  if (!list.length) return values.find((value) => value === null) ?? values[0]
  if (list.every((value) => typeof value === 'number')) return list.reduce((total, value) => total + value, 0)
  if (list.every(Array.isArray)) return list.flat()
  if (list.every((value) => typeof value === 'boolean')) return list.some(Boolean)
  if (list.every(isRecord)) return Object.fromEntries([...new Set(list.flatMap((value) => Object.keys(value)))].map((key) => [key, sum(list.map((value) => value[key]))]))
  return list[0]
}
export const concat = (results: Any[]) => results.flatMap((value) => value || [])
export const newest = (values: Array<number | undefined>) => { const list = values.filter((value): value is number => Boolean(value)); return list.length ? Math.max(...list) : undefined }

const compare = (left: Any, right: Any) => {
  const a = Number(left), b = Number(right)
  return left !== '' && right !== '' && left != null && right != null && Number.isFinite(a) && Number.isFinite(b) ? a - b : String(left ?? '').localeCompare(String(right ?? ''))
}
const MAX_ROWS = 2000
/** 每家店都从第 1 页取够，合起来才能重新排、重新切 */
export async function readPages(args: Any[], each: Each, invoke: Invoke) {
  if (!each.pages) return invoke(...args)
  const input = args[0] || {}
  const need = Math.max(1, Number(input.page) || 1) * Math.max(1, Number(input.pageSize) || 25)
  if (need > MAX_ROWS) refuse('翻得太后了，请先选一家店，或用搜索缩小范围')
  const rows = each.pages.rows(args)
  const pageSize = Math.max(10, Math.min(each.pages.max, need))
  const first = await invoke({ ...input, page: 1, pageSize }, ...args.slice(1))
  const all = [...(first?.[rows] || [])]
  for (let page = 2; all.length < Math.min(need, Number(first?.total) || 0); page += 1) {
    const next = (await invoke({ ...input, page, pageSize }, ...args.slice(1)))?.[rows] || []
    if (!next.length) break
    all.push(...next)
  }
  return { ...first, [rows]: all }
}
/** 不带搜索词全部读出来，在这里搜 */
const SEARCH_ROWS = 5000
export async function searchPages(ctx: ScopeContext, search: NonNullable<Spec['profitSearch']>, args: Any[], invoke: Invoke) {
  const input = args[0] || {}
  const query = String(input.search || '').trim().toLowerCase()
  if (!query) return invoke(...args)
  const names = await ctx.campaigns()
  let first: Any
  const all: Any[] = []
  for (let page = 1; ; page += 1) {
    const next = await invoke({ ...input, search: undefined, page, pageSize: 100 }, ...args.slice(1))
    first ??= next
    if ((Number(first?.total) || 0) > SEARCH_ROWS) refuse('记录太多了，请先选一家店，或缩短时间再搜')
    all.push(...(next?.items || []))
    if (!next?.items?.length || all.length >= (Number(first?.total) || 0)) break
  }
  const found = all.filter((row) => search.text(row, names.get(String(row.campaignId))?.name || '').toLowerCase().includes(query))
  const page = Math.max(1, Math.trunc(Number(input.page) || 1))
  const pageSize = Math.min(100, Math.max(10, Math.trunc(Number(input.pageSize) || Number(first?.pageSize) || 20)))
  return { ...first, items: found.slice((page - 1) * pageSize, page * pageSize), total: found.length, page, pageSize, summary: search.summary(found) }
}
export function mergePage(results: Any[], args: Any[], rows: string, value: (row: Any, sortBy: string) => Any, fallback: { sortBy: string; size: number }) {
  const input = args[0] || {}
  const sortBy = String(input.sortBy || fallback.sortBy)
  const direction = input.sortDirection === 'asc' ? 1 : -1
  const page = Math.max(1, Number(input.page) || 1)
  const pageSize = Math.max(1, Number(input.pageSize) || fallback.size)
  const all = concat(results.map((result) => result[rows])).sort((a, b) => direction * compare(value(a, sortBy), value(b, sortBy)))
  return { page, pageSize, items: all.slice((page - 1) * pageSize, page * pageSize), total: results.reduce((total, result) => total + (Number(result.total) || 0), 0) }
}

/* ------------------------------------------------------------------ 去掉成本利润 */
/** 数字变 0、数字文字变 '0'，页面照常能算、能显示 */
export const ZERO = Symbol('zero')
/** 逐层找这些字段，换成页面能接受的空值；undefined = 整个去掉 */
export function blank(value: Any, fields: Record<string, unknown>): Any {
  if (Array.isArray(value)) return value.map((item) => blank(item, fields))
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
    if (!Object.hasOwn(fields, key)) return [[key, blank(item, fields)]]
    const empty = fields[key]
    if (empty === undefined) return []
    if (item === undefined || item === null) return [[key, item]]
    return [[key, empty === ZERO ? (typeof item === 'number' ? 0 : typeof item === 'string' ? '0' : null) : structuredClone(empty)]]
  }))
}
export { PROFIT_WORDS }

/* ------------------------------------------------------------------ 最后再查一遍：有没有漏出别家店 */
export async function foreignMarks(ctx: ScopeContext, ads: boolean) {
  const own = new Set([...ctx.shops.flatMap((shop) => [shop.id, ...(shop.otherIds || [])])])
  const ids = new Set(ctx.foreignShops.flatMap((shop) => [shop.id, ...(shop.otherIds || [])]).filter((id) => id && !own.has(id)))
  const ownNames = new Set(ctx.shops.map((shop) => shop.name))
  const names = new Set(ctx.foreignShops.map((shop) => shop.name).filter((name) => name && !ownNames.has(name)))
  if (ads) {
    const stores = await ctx.stores()
    const bindings = await ctx.bindings()
    const mine = bindings.filter((item) => stores.has(item.storeId))
    for (const item of bindings) {
      if (stores.has(item.storeId)) continue
      if (item.storeId) ids.add(item.storeId)
      if (item.advertiserId && !mine.some((own) => own.advertiserId === item.advertiserId)) ids.add(item.advertiserId)
      if (item.storeName && !ownNames.has(item.storeName) && !mine.some((own) => own.storeName === item.storeName)) names.add(item.storeName)
    }
    for (const key of stores) ids.delete(key)
  }
  return { ids, names }
}
export function leaks(value: unknown, marks: { ids: Set<string>; names: Set<string> }) {
  let found = false
  walk(value, (text, key) => {
    if (found || !text) return
    if (marks.ids.has(text) || (/shop|store/i.test(key) && marks.names.has(text))) { found = true; return }
    // 平台:店铺:商品、店铺:商品 这样拼起来的编号
    if (text.length < 300 && text.includes(':') && text.split(':').some((part) => marks.ids.has(part))) found = true
  })
  return found
}
/** 报错里带到别家店的名字、编号就换成通用的话 */
export function cleanError(message: string, marks: { ids: Set<string>; names: Set<string> }, seeProfit = true) {
  const lower = message.toLowerCase()
  if ([...marks.ids, ...marks.names].some((word) => word.length > 1 && lower.includes(word.toLowerCase()))) return '没有做成，请找店主在电脑端看看原因'
  if (!seeProfit && /\d/.test(message) && PROFIT_WORDS.test(message)) return '没有做成，请找店主在电脑端看看原因'
  return message
}
