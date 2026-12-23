import { shiftDate, type SiShopState } from '../../../shared/sellerInventory'
import type { SiSettlement } from '../../../shared/shopProfit'
import type { SettlementPage } from './settlementReader'

/**
 * 补漏掉的结算单。平时只从最新的往回读，读到大多是已有的就停；中途断过一次，断掉的那几天以后就再也读不到了。
 * 所以最新的读完以后，按到账日看哪天明显偏少，直接翻到那天补齐。一次只补几页，补到哪记在店铺状态里，下次接着补。
 */
const LOOK_BACK_DAYS = 90
const NEAR_DAYS = 10
/** 平时一天不到这么多条的店不用看：每次同步都会重读最新 800 条，自己就补上了 */
const MIN_USUAL = 40
/** 不到平时一半才算漏 */
const LOW_SHARE = 0.5
export const GAP_PAGE = 200
/** 每次同步最多补几页 */
export const MAX_GAP_PAGES = 8
/** 按已有的条数估位置，往前多看几条 */
const OVERLAP = 20
/** 平台翻不到那么靠后，试过这么多次就不试了 */
const MAX_STUCK = 3

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0

/** 哪些到账日明显偏少，最近的在前。只看已有数据的范围；第一天本来就只读了一半，今天的还没到齐，都不算 */
export function findSettlementGaps(days: Map<string, number>, today: string, checked: Record<string, string> = {}): string[] {
  const known = [...days.keys()].sort()
  if (!known.length) return []
  const overall = median([...days.values()])
  const first = [shiftDate(known[0]!, 1), shiftDate(today, -LOOK_BACK_DAYS)].sort()[1]!
  const last = [known[known.length - 1]!, shiftDate(today, -1)].sort()[0]!
  const out: string[] = []
  for (let date = last; date >= first; date = shiftDate(date, -1)) {
    if (checked[date]) continue
    const near: number[] = []
    for (let step = -NEAR_DAYS; step <= NEAR_DAYS; step += 1) {
      const count = step ? days.get(shiftDate(date, step)) : 0
      if (count) near.push(count)
    }
    const usual = near.length >= 5 ? median(near) : overall
    if (usual >= MIN_USUAL && (days.get(date) || 0) < usual * LOW_SHARE) out.push(date)
  }
  return out
}

export async function fillSettlementGaps(input: {
  state: SiShopState
  today: string
  dayOf: (settledAt: number) => string
  /** 到账日 → 已有几条 */
  countByDay: () => Map<string, number>
  /** 从第几条起读一页，最新的在前 */
  read: (from: number) => Promise<SettlementPage<SiSettlement>>
  save: (records: SiSettlement[]) => void
  saveState: () => void
  report: (date: string) => void
  pause: () => Promise<unknown>
}) {
  const { state, today } = input
  const oldest = shiftDate(today, -LOOK_BACK_DAYS)
  const checked = (state.settlementChecked = Object.fromEntries(Object.entries(state.settlementChecked || {}).filter(([date]) => date >= oldest)))
  const newerThan = (date: string) => [...input.countByDay()].reduce((sum, [day, count]) => sum + (day > date ? count : 0), 0)
  const settle = (date: string, result: 'done' | 'unreachable') => {
    checked[date] = result
    state.settlementGap = undefined
  }
  // 隔了一次同步再接着读：往前多看几条，免得正好错开
  if (state.settlementGap?.aligned) state.settlementGap.skip -= OVERLAP

  for (let page = 0; page < MAX_GAP_PAGES; page += 1) {
    // 没补完的先补完：补到一半条数可能已经不算少了
    const date = state.settlementGap?.date ?? findSettlementGaps(input.countByDay(), today, checked)[0]
    if (!date) break
    const gap = (state.settlementGap ??= { date, skip: -OVERLAP })
    input.report(date)
    if (page) await input.pause()
    const from = Math.max(0, newerThan(date) + gap.skip)
    const { records, count, total } = await input.read(from)
    const dates = records.flatMap((record) => (record.settledAt ? [input.dayOf(record.settledAt)] : []))
    const sorted = dates.every((day, index) => !index || day <= dates[index - 1]!)
    if (!sorted || (!dates.length && (count > 0 || from < total))) {
      // 顺序不对，或后面明明还有却不给：这次先算了
      gap.stuck = (gap.stuck || 0) + 1
      if (gap.stuck >= MAX_STUCK) settle(date, 'unreachable')
      input.saveState()
      console.warn('[seller-inventory] 结算单翻不到那天', { shopKey: state.shopKey, date, from, total })
      return
    }
    input.save(records)
    if (!gap.aligned && from > 0 && (!dates.length || dates[0]! <= date)) {
      // 一上来就已经是那天或更早：估得太靠后，前面可能还有，退一页
      gap.skip -= GAP_PAGE
    } else if ((count < GAP_PAGE && from + count >= total) || dates[dates.length - 1]! < date) {
      settle(date, 'done')
    } else {
      gap.aligned = true
      gap.skip = from + count - newerThan(date)
    }
    input.saveState()
  }
}
