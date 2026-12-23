/**
 * 小扳手、高瑞（同一套系统）的用量记录：平台真正扣了多少、退了多少。
 * 拿来和自己的账本对：对上的换成真实扣费，账本里没有的补进来。纯计算，读接口在 main/modules/clone/spendRecords.ts。
 */
import type { SpendItem, SpendReal, SpendRow, SpendUse } from './spendLedger'
import { isCatalogVideoModelName } from './videoModels'

/** 平台公开设置写明 500000 = 1 元 */
export const QUOTA_PER_YUAN = 500_000

export type PlatformLog = { at: number; refund: boolean; model: string; yuan: number; rate?: number; taskId?: string; seconds?: number; input?: number; output?: number }

const CONSUME = 2
const REFUND = 6
const num = (value: unknown) => { const n = typeof value === 'string' && value.trim() ? Number(value) : value; return typeof n === 'number' && Number.isFinite(n) ? n : undefined }

/** 接口返回 → 记录；不认识的行跳过。不是这种格式返回 undefined */
export function parsePlatformLogs(raw: unknown): PlatformLog[] | undefined {
  const data = (raw as { data?: any } | null)?.data
  const rows = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : undefined
  if (!rows) return undefined
  return rows.slice(0, 20_000).flatMap((row: any): PlatformLog[] => {
    const type = num(row?.type)
    const at = num(row?.created_at)
    const quota = num(row?.quota)
    if ((type !== CONSUME && type !== REFUND) || !at || at < 1e9 || at > 1e11 || quota === undefined) return []
    let other: Record<string, any> = {}
    try { other = (typeof row.other === 'string' ? JSON.parse(row.other || '{}') : row.other) || {} } catch { /* 只是附加信息 */ }
    const content = String(row.content || '')
    const taskId = String(row.task_id || other.task_id || other.taskId || /\btask_[A-Za-z0-9_-]{6,}/.exec(content)?.[0] || '').trim().slice(0, 200)
    // 单独给这个用户定的倍率优先，-1 表示没有
    const special = num(other.user_group_ratio)
    const rate = special !== undefined && special > 0 ? special : num(other.group_ratio)
    const seconds = num(other.seconds) ?? num(other.duration) ?? num(/\bseconds\W{1,4}(\d+(?:\.\d+)?)/i.exec(content)?.[1])
    const [input, output] = [num(row.prompt_tokens), num(row.completion_tokens)]
    return [{
      at: at * 1000, refund: type === REFUND || quota < 0, model: String(row.model_name || other.model_name || '').slice(0, 120), yuan: Math.abs(quota) / QUOTA_PER_YUAN,
      ...(rate !== undefined && rate > 0 && rate <= 100 ? { rate } : {}), ...(taskId ? { taskId } : {}), ...(seconds ? { seconds } : {}), ...(input || output ? { input: input || 0, output: output || 0 } : {}),
    }]
  })
}

/** 任务号前面可能带着平台名 */
export const bare = (id: string) => id.slice(id.lastIndexOf(':') + 1)
const money = (yuan: number) => Number(yuan.toFixed(6))
const useOf = (log: PlatformLog): SpendUse => (isCatalogVideoModelName(log.model) || /video|veo|omni.*flash|seedance|minimax-h|kling|sora/i.test(log.model) ? 'video' : /image|banana|flux|seedream/i.test(log.model) ? 'image' : 'chat')
/** 交的时候两边各记各的时间，差不了几分钟 */
const NEAR = 3 * 60_000
/** 刚发生的先不补：自己的账本可能还没写进去 */
const SETTLED = 10 * 60_000

/** 同一个模型，一边多写了日期：gpt-x 和 gpt-x-2026-01-01。only = 只是名字开头一样，后面不是日期 */
function sameStem(a: string, b: string): 'dated' | 'only' | undefined {
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  if (!short || short === long || !long.startsWith(short)) return undefined
  const rest = long.slice(short.length)
  return /^[-@](20\d{2}(-?\d{2}){0,2}|(0[1-9]|1[0-2])\d{2})$/.test(rest) ? 'dated' : /^[-@:]/.test(rest) ? 'only' : undefined
}

export type Reconciled = { /** 对上的，金额有变化的才在里面 */ reals: Array<{ key: string } & SpendReal>; /** 账本里没有的 */ added: SpendRow[]; /** 平台实际用的倍率 */ rate?: number }

export function reconcile(platform: string, items: SpendItem[], logs: PlatformLog[], known: Map<string, SpendReal>, now: number): Reconciled {
  const mine = items.filter((item) => item.platform === platform && !item.own)
  const byTask = new Map(mine.flatMap((item) => (item.taskId ? [[bare(item.taskId), item] as const] : [])))
  const base = new Map<SpendItem, number>()
  const back = new Map<SpendItem, number>()
  const plus = (map: Map<SpendItem, number>, item: SpendItem, yuan: number) => map.set(item, (map.get(item) || 0) + yuan)
  const loose: PlatformLog[] = []
  const looseBacks = new Map<string, number>()
  for (const log of logs) {
    const item = log.taskId ? byTask.get(bare(log.taskId)) : undefined
    if (item) plus(log.refund ? back : base, item, log.yuan)
    else if (!log.refund) loose.push(log)
    else if (log.taskId) looseBacks.set(bare(log.taskId), (looseBacks.get(bare(log.taskId)) || 0) + log.yuan)
  }

  // 没有任务号的：同一个模型、时间最近、秒数和用量都不矛盾的配一对
  const times = mine.filter((item) => !base.has(item)).sort((a, b) => a.at - b.at)
  const pairs = loose.flatMap((log) => {
    const out: Array<{ log: PlatformLog; item: SpendItem; gap: number }> = []
    for (const item of times) {
      if (item.at < log.at - NEAR) continue
      if (item.at > log.at + NEAR) break
      if (item.model !== log.model) continue
      if (log.taskId && item.taskId && bare(log.taskId).slice(0, 5) === bare(item.taskId).slice(0, 5)) continue
      if (log.seconds && item.seconds && log.seconds !== item.seconds) continue
      if (log.input !== undefined && item.input !== undefined && (log.input !== item.input || log.output !== item.output)) continue
      out.push({ log, item, gap: Math.abs(item.at - log.at) })
    }
    return out
  }).sort((a, b) => a.gap - b.gap)
  const taken = new Set<PlatformLog>()
  for (const { log, item } of pairs) {
    if (taken.has(log) || base.has(item)) continue
    taken.add(log)
    base.set(item, log.yuan)
    const refund = log.taskId ? looseBacks.get(bare(log.taskId)) : undefined
    if (refund) plus(back, item, refund)
  }

  // 名字只差日期、用量一模一样、时间相近的也是同一笔；要两边都只有一个能配的才敢并，不然补进来标「拿不准」。
  // 刚发生的先等等：旁边可能还有一样的没写出来
  const alike = loose.filter((log) => !taken.has(log) && !log.taskId && log.input && log.output !== undefined && log.at <= now - SETTLED).flatMap((log) => times.flatMap((item) => {
    if (base.has(item) || item.taskId || item.input !== log.input || item.output !== log.output || Math.abs(item.at - log.at) > NEAR) return []
    const stem = sameStem(item.model, log.model)
    return stem ? [{ log, item, stem }] : []
  }))
  const unsure = new Set<PlatformLog>()
  for (const { log, item, stem } of alike) {
    const alone = alike.every((one) => (one.log === log) === (one.item === item))
    if (stem !== 'dated' || !alone) { unsure.add(log); continue }
    taken.add(log)
    base.set(item, log.yuan)
  }

  const reals: Reconciled['reals'] = []
  for (const item of new Set([...base.keys(), ...back.keys()])) {
    const before = known.get(item.key) || (item.real && item.yuan !== undefined ? { yuan: item.yuan, base: item.base, refund: item.refund, job: item.job } : undefined)
    // 平台只留最近的记录，先扣的那半笔、以前退的可能已经看不到了：扣的和退的都不比记过的少
    const refunded = before?.refund ?? Math.max(0, (before?.base ?? 0) - (before?.yuan ?? 0))
    const charged = before && (before.base ?? before.yuan + refunded)
    const seen = base.get(item)
    const paid = seen === undefined ? charged : money(Math.max(seen, charged ?? 0))
    const refund = money(Math.max(back.get(item) || 0, refunded))
    // 只看到退款、没看到扣了多少：没做成的是全退，别的说不清就先不动
    if (paid === undefined && !item.failed) continue
    const yuan = paid === undefined ? 0 : money(Math.max(0, paid - refund))
    if (before && before.yuan === yuan && charged === paid && refunded === refund) continue
    reals.push({ key: item.key, yuan, ...(paid === undefined ? {} : { base: paid }), ...(refund ? { refund } : {}), ...(before?.job ? { job: before.job } : {}) })
  }

  // 一个任务可能扣了几次（先扣一笔，做完补差价）：合成一笔
  const added = new Map<string, SpendRow>()
  loose.forEach((log, index) => {
    if (taken.has(log) || log.at > now - SETTLED) return
    const id = log.taskId ? bare(log.taskId) : `log-${log.at}-${index}`
    const use = useOf(log)
    const old = added.get(id)
    const paid = (old?.base || 0) + log.yuan
    const refund = log.taskId ? looseBacks.get(id) || 0 : 0
    added.set(id, {
      at: old ? Math.min(old.at, log.at) : log.at, kind: use, platform, model: log.model, taskId: id, real: true, imported: true, base: paid, yuan: money(Math.max(0, paid - refund)),
      ...(unsure.has(log) ? { unsure: true } : {}),
      ...(refund >= paid && refund > 0 ? { failed: true } : {}), ...(log.seconds ? { seconds: log.seconds } : {}), ...(log.input === undefined ? {} : { input: log.input, output: log.output }),
    })
  })
  const latest = logs.filter((log) => log.rate !== undefined && !log.refund).sort((a, b) => b.at - a.at)[0]
  return { reals, added: [...added.values()], ...(latest ? { rate: latest.rate } : {}) }
}
