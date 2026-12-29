/** 只看不动：补货清单、选品上新清单。和「AI 店长 → 商品」页同一份，不下单、不改库存、不上架。 */
import { GROWTH_KIND_ZH, GROWTH_PATTERNS, type GrowthKind, type GrowthPattern } from '../../../../shared/aiManagerGrowth'
import { SUPPLY_STATES, type SupplyFlag, type SupplyGapKind, type SupplyState, type SupplyView } from '../../../../shared/aiManagerSupply'
import { normalizeProductCode } from '../../../../shared/productCode'
import { deps, limitOf, list, unique } from './storeOpsDeps'
import type { ClaudeSkill } from './types'

const MAX_ROWS = 50
export const SUPPLY_STATE_ZH: Record<SupplyState, string> = { buy: '要补', check: '先数实物', unsure: '看不准', loss: '亏钱，不建议补' }
export const SUPPLY_FLAG_ZH: Record<SupplyFlag, string> = {
  new: '新款，卖了不到两周', few: '近 30 天卖得太少', burst: '近 7 天多半是某一天卖的',
  links: '几个链接各报各的库存，可能是同一堆货', gap: '盘点的数和平台不一样，先核对', never: '卖得多但从没盘点过',
  part: '只缺其中几个规格：sold7、stock、daysLeft 只说这几个，sold30、profit30 是整款的；规格要是停卖了就别补',
}
const kindZh = (kind: SupplyGapKind) => (kind === 'phone_strap' ? '手机挂绳' : kind === 'phone_case' ? '手机壳' : GROWTH_KIND_ZH[kind as GrowthKind])
const patternZh = (pattern?: GrowthPattern) => GROWTH_PATTERNS.find((item) => item.key === pattern)?.zh
const round = (value: number | null | undefined) => (value === null || value === undefined ? undefined : Math.round(value))

async function view(): Promise<SupplyView | null> {
  const result = await deps().supply()
  return 'empty' in result ? null : result
}
const none = (name: string) => ({ do: name, status: 'failed' as const, message: '还没有店铺数据，先同步一次店铺' })
const stale = (data: SupplyView) => (data.staleShops.length ? `；${data.staleShops.join('、')} 的数据没跟上，数可能旧了` : '')

async function restock(command: any) {
  const data = await view()
  if (!data) return none('restock')
  const wanted = unique(list(command.codes)).map(normalizeProductCode)
  const rows = data.rows.filter((row) => !wanted.length || wanted.includes(row.code))
  const count = (state: SupplyState) => rows.filter((row) => row.state === state).length
  const buy = rows.filter((row) => row.state === 'buy')
  const priced = buy.filter((row) => row.money !== null)
  return {
    do: 'restock', status: 'done' as const,
    message: `要补 ${buy.length} 款${priced.length ? `，填了进价的 ${priced.length} 款货款约 ${Math.round(priced.reduce((sum, row) => sum + row.money!, 0)).toLocaleString('en-US')} ${data.currency}` : ''}；先数实物 ${count('check')} 款；看不准 ${count('unsure')} 款；亏钱不建议补 ${count('loss')} 款。只是建议，下单前先数实物${stale(data)}`,
    detail: {
      rule: `建议补 = 近 7 天日均 ×（到货 ${data.leadDays} 天 + 到货后再够卖 ${data.safetyDays} 天）− 库存`, currency: data.currency,
      rows: rows.slice(0, limitOf(command.limit, 30, MAX_ROWS)).map((row) => ({
        code: row.code || undefined, title: row.code ? undefined : row.title, result: SUPPLY_STATE_ZH[row.state], why: row.flags.length ? row.flags.map((flag) => SUPPLY_FLAG_ZH[flag]) : undefined, shops: row.shops, links: row.links,
        sold7: row.units7, wholeSold7: row.whole7, sold30: row.units30, daily: row.daily, stock: row.stock, counted: row.counted, countedStock: row.countedStock, backendStock: row.backendStock, daysLeft: row.daysLeft,
        ifSamePile: row.shared, buy: row.suggest ?? undefined, variants: row.variants.length ? row.variants : undefined,
        unitCost: row.unitCost ?? '缺进价', money: row.money ?? undefined, profit30: row.profit30 ?? '还算不出', profitIsGuess: row.profitGuess,
      })),
      cannotTellStyle: data.skipped, notListed: wanted.filter((code) => !rows.some((row) => row.code === code)),
    },
  }
}

async function pickNew(command: any) {
  const data = await view()
  if (!data) return none('pick_new')
  const limit = limitOf(command.limit, 20, MAX_ROWS)
  return {
    do: 'pick_new', status: 'done' as const,
    message: `值得上的 ${data.picks.length} 款，只有方向的 ${data.ideas.length} 个，卖得好却没建资料的 ${data.gaps.length} 个${data.dropped.noCost ? `；${data.dropped.noCost} 款没进价，没列` : ''}。按标题认的图案，上之前先看图${stale(data)}`,
    detail: {
      currency: data.currency,
      picks: data.picks.slice(0, limit).map((item) => ({
        from: item.source === 'library' ? '商品库里有资料，还没上架' : '挑过的货源', code: item.code, title: item.title, kind: kindZh(item.kind), pattern: patternZh(item.pattern), url: item.url, image: item.image,
        likeSeller: item.like && { code: item.like.code, kind: kindZh(item.like.kind), sold30: item.like.units30 }, kindSold30: item.kindUnits30,
        referenceVideo: item.video && { views: item.video.views, orders: item.video.orders, samePattern: item.video.samePattern },
        price: round(item.price) ?? '还算不出', cost: round(item.cost) ?? '缺进价', costText: item.costText || undefined, leftEach: round(item.left?.amount) ?? '还算不出', supplierSales: item.sales ?? undefined,
        careful: [item.unsure ? '标题认不出图案，先看图确认店里有没有' : '', item.care ? '别做成大牌那种四叶草，会侵权' : ''].filter(Boolean),
      })),
      ideas: data.ideas.map((item) => ({ kind: kindZh(item.kind), pattern: patternZh(item.pattern), title: item.title, keyword: item.keyword, facts: item.params })),
      sellingWithoutRecord: data.gaps.slice(0, limit).map((item) => ({ kind: kindZh(item.kind), code: item.code, title: item.title, sold30: item.units30, sold7: item.units7, amount30: item.amount30, links: item.links, liveLinks: item.liveLinks, shops: item.shops, price: item.price, missing: item.code ? '有款号，没建资料' : item.noneInLibrary ? '商品库里这个品类一个都没有' : '没写款号，分不清是哪款' })),
    },
  }
}

export const storeSupplySkills: ClaudeSkill[] = [
  {
    do: 'restock', group: 'read', max: 5, run: restock,
    check: (command) => {
      if (command.codes !== undefined && !Array.isArray(command.codes)) throw new Error('codes 要写成列表')
      if (list(command.codes).length > MAX_ROWS) throw new Error(`一次最多看 ${MAX_ROWS} 个款号`)
    },
    about: `补货清单：每款日均、库存、还能卖几天、补多少、要多少钱、近 30 天赚没赚；分${SUPPLY_STATES.map((state) => SUPPLY_STATE_ZH[state]).join('、')}四种。只列清单，不下单、不改库存。可用 codes、limit`,
    example: { do: 'restock', limit: 20 },
  },
  { do: 'pick_new', group: 'read', max: 5, run: pickNew, about: '选品上新清单：值得上的款和理由（像哪个卖得好的款、参考视频播放、价位、进价），和卖得好却没建资料的。只列清单，不上架、不买货', example: { do: 'pick_new' } },
]
