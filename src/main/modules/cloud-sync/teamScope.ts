import type { TeamRelayActor } from '../../../shared/cloud/team'
import { RELAY_MODULES } from '../../../shared/cloud/relay'
import { relayRule } from '../../../shared/cloud/teamRules'
import { PROFIT_STRIPPED, SHOP_SCOPED } from '../../../shared/cloud/teamScope'
import { NO_SHOP, PICK_SHOP, refuse, rememberPaths, REFUSED_ITEM, scopeContext, TeamScopeError, type ScopeContext } from './teamScopeData'
import { TEAM_SCOPE_METHODS } from './teamScopeMethods'
import { at, cleanError, foreignMarks, leaks, noShop, put, readPages, searchPages, type Invoke, type Spec } from './teamScopeTools'

/**
 * 子账号操作店主电脑：执行前查参数是不是他的店，执行后去掉别家店和成本利润。
 *
 * 网页代办（relayWorker）和成员的电脑端（ipc）都用 runScoped：它会按店分别查、再合并合计，
 * 报错也会处理。只有 scopeArgs / scopeResult 时，管着几家店又没选店的合计类功能会让他先选一家。
 */
export { setTeamScopeDepsForTest } from './teamScopeData'
export { TEAM_SCOPE_METHODS } from './teamScopeMethods'

type Args = any[]
const specOf = (ns: string, method: string): Spec | undefined => (Object.hasOwn(TEAM_SCOPE_METHODS, ns) && Object.hasOwn(TEAM_SCOPE_METHODS[ns]!, method) ? TEAM_SCOPE_METHODS[ns]![method] : undefined)
const isLimited = (actor: TeamRelayActor | null | undefined): actor is TeamRelayActor => Boolean(actor && (actor.shops !== null || !actor.switches.includes('seeProfit')))

/** 电脑端通道名 → 命名空间和方法（成员电脑端的 ipc 用） */
export function relayMethodOf(channel: string): { ns: string; method: string } | null {
  for (const [ns, mod] of Object.entries(RELAY_MODULES)) if (channel.startsWith(mod.channel)) return { ns, method: channel.slice(mod.channel.length) }
  return null
}

/** 登记了才放行；没登记的，规则里写明不含店铺 / 利润数据才行 */
function specFor(ctx: ScopeContext, ns: string, method: string, args: Args) {
  const key = `${ns}.${method}`
  const rule = relayRule(ns, method, args)
  const spec = specOf(ns, method)
  if (ctx.scoped && !(spec?.shop && SHOP_SCOPED.has(key)) && (!rule || rule.shopData)) refuse('这个功能还不能只看部分店铺，请找店主')
  if (!ctx.seeProfit && !(spec?.profit && PROFIT_STRIPPED.has(key)) && (!rule || rule.profitData)) refuse('需要店主开通「看成本和利润」')
  return spec
}

async function checkArgs(ctx: ScopeContext, spec: Spec | undefined, args: Args): Promise<Args> {
  let next = args
  if (ctx.scoped && spec?.shop) {
    if (!ctx.keys.length) refuse(NO_SHOP)
    next = (await spec.shop.args?.(ctx, next)) || next
  }
  if (!ctx.seeProfit && spec?.profitArgs) next = (await spec.profitArgs(next, ctx)) || next
  return next
}

/** 变成 JSON 副本，顺便去掉任何成员都不该看到的 */
function cleanAll(spec: Spec | undefined, value: any) {
  const next = value === undefined ? null : JSON.parse(JSON.stringify(value))
  return spec?.clean && next !== null ? JSON.parse(JSON.stringify(spec.clean(next))) : next
}

async function cleanResult(ctx: ScopeContext, spec: Spec | undefined, ns: string, args: Args, value: any): Promise<any> {
  // 和网页收到的一样先变成 JSON：后面改的都是副本，不会动到电脑里的缓存
  let next = cleanAll(spec, value)
  if (ctx.scoped && spec?.shop?.result && next !== null) next = await spec.shop.result(ctx, next, args)
  if (!ctx.seeProfit && spec?.profit && next !== null) next = spec.profit(next, args, ctx)
  next = next === undefined ? null : JSON.parse(JSON.stringify(next))
  if (ctx.scoped) {
    // 切成几段文字传的列表也要看里面
    const seen = Array.isArray(next) && next.length && next.every((item) => typeof item === 'string' && /^\s*\[[{\]]/.test(item)) ? next.map((item) => JSON.parse(item)) : next
    if (leaks(seen, await foreignMarks(ctx, ns === 'tiktokGmvMax'))) refuse('结果里有其他店的内容，没有给你看，请找店主')
    rememberPaths(ctx.actor.memberId, seen)
  }
  return next
}

const pickedAll = (args: Args, path?: string) => !path || noShop(at(args, path))

/** 执行前：参数不合规就抛出给成员看的话 */
export async function scopeArgs(actor: TeamRelayActor | null | undefined, ns: string, method: string, args: Args): Promise<Args> {
  if (actor) args = specOf(ns, method)?.member?.(args) ?? args
  if (!isLimited(actor)) return args
  const ctx = await scopeContext(actor)
  const spec = specFor(ctx, ns, method, args)
  let next = await checkArgs(ctx, spec, args)
  // 只搜这几样要自己翻页，只有 runScoped 能做
  if (!ctx.seeProfit && spec?.profitSearch && next[0]?.search) refuse('这里先不要搜索，请用筛选')
  if (!ctx.scoped || !spec?.shop) return next
  const { each, many, manyAt } = spec.shop
  // 这类要按店重算，只有 runScoped 能做；只有一家店时直接指定那家
  if (many && !manyAt) refuse(REFUSED_ITEM)
  const path = each?.at ?? (many ? manyAt : undefined)
  if (path && pickedAll(next, path)) {
    const keys = each?.ads ? [...await ctx.stores()] : ctx.keys
    if (keys.length !== 1) refuse(PICK_SHOP)
    next = put(next, path, keys[0])
  }
  return next
}

/** 执行后：去掉别家店、去掉成本利润 */
export async function scopeResult(actor: TeamRelayActor | null | undefined, ns: string, method: string, args: Args, result: unknown): Promise<any> {
  if (!isLimited(actor)) return actor && specOf(ns, method)?.clean ? cleanAll(specOf(ns, method), result) : result
  const ctx = await scopeContext(actor)
  return cleanResult(ctx, specFor(ctx, ns, method, args), ns, args, result)
}

/** 检查参数 → 执行 → 清理结果；店主和「全部店铺 + 能看利润」的成员原样执行 */
export async function runScoped(actor: TeamRelayActor | null | undefined, ns: string, method: string, args: Args, invoke: Invoke): Promise<any> {
  if (actor) args = specOf(ns, method)?.member?.(args) ?? args
  if (!isLimited(actor)) {
    const result = await invoke(...args)
    return actor && specOf(ns, method)?.clean ? cleanAll(specOf(ns, method), result) : result
  }
  const ctx = await scopeContext(actor)
  try {
    const spec = specFor(ctx, ns, method, args)
    const next = await checkArgs(ctx, spec, args)
    const { each, many, manyAt } = (ctx.scoped && spec?.shop) || {}
    const search = ctx.seeProfit ? undefined : spec?.profitSearch
    const call: Invoke = search ? (...input) => searchPages(ctx, search, input, invoke) : invoke
    let result: any
    if (many && pickedAll(next, manyAt)) result = await many(ctx, next, call)
    else if (each && pickedAll(next, each.at)) {
      const keys = each.ads ? [...await ctx.stores()] : ctx.keys
      const results = []
      for (const key of keys) results.push(await readPages(put(next, each.at, key), each, call))
      result = await each.merge(results, next, ctx, keys)
    } else result = await call(...next)
    return await cleanResult(ctx, spec, ns, next, result)
  } catch (error) {
    if (error instanceof TeamScopeError) throw error
    const message = String((error as Error)?.message ?? error)
    if (!ctx.scoped) throw new Error(cleanError(message, { ids: new Set(), names: new Set() }, ctx.seeProfit))
    throw new Error(cleanError(message, await foreignMarks(ctx, true).catch(() => ({ ids: new Set<string>(), names: new Set<string>() })), ctx.seeProfit))
  }
}
