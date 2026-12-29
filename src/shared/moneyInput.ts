// 手填的金额（样品成本、运费）怎么认：越南人写 150.000 是十五万，不能当成 150。纯函数，单测在 test/creator-money-input.smoke.ts。
//
//   没有小数的币种（越南盾、印尼盾等）：点、逗号、空格都是千分位，必须正好三位一组；「150.5」「15.00」这种看不懂，不猜
//   有小数的币种（泰铢、令吉、美元等）：
//     点和逗号都有 → 后面那个是小数点（1,234.56 / 1.234,56）
//     只有一种 → 后面 1～2 位是小数（12,5 / 0.50）；正好 3 位是千分位（1.234 = 一千二百三十四），除非前面是 0（0.500 = 半块）
//   别的写法（30k、负数、字母）一律看不懂，让人重填

export type MoneyInput = { state: 'empty' } | { state: 'bad' } | { state: 'ok'; value: number }

const NO_DECIMALS = new Set(['VND', 'IDR', 'JPY', 'KRW', 'CLP'])
/** 单价再低也不会不到 1000 的币种 */
const BIG_NUMBERS = new Set(['VND', 'IDR'])
const code = (currency?: string) => String(currency || 'VND').toUpperCase()

const SYMBOL = '(?:VND|VNĐ|IDR|RP|MYR|RM|THB|USD|PHP|SGD|S\\$|GBP|CNY|JPY|KRW|[₫đ฿$₱£¥₩]|\\s)+'
/** 币种符号只在头尾认，夹在数字中间的不管 */
const EDGES = new RegExp(`^${SYMBOL}|${SYMBOL}$`, 'gi')
/** 三位一组，用的是同一种分隔符 */
const GROUPED = /^[1-9]\d{0,2}([., ])\d{3}(?:\1\d{3})*$/
const digits = (text: string) => Number(text.replace(/\D/g, ''))

function parse(text: string, currency?: string): number | undefined {
  // NFKC：全角数字和标点也认，不换行空格变成普通空格
  const raw = text.normalize('NFKC').replace(EDGES, '')
  if (/^\d+$/.test(raw)) return Number(raw)
  if (GROUPED.test(raw)) return digits(raw)
  const cut = raw.match(/^(.*\d)([.,])(\d{1,2})$/)
  if (NO_DECIMALS.has(code(currency))) {
    // 「150.000,00」：小数全是 0，还是十五万
    return cut && /^0+$/.test(cut[3]) && GROUPED.test(cut[1]) && !cut[1].includes(cut[2]) ? digits(cut[1]) : undefined
  }
  if (/^0[.,]\d+$/.test(raw)) return Number(raw.replace(',', '.'))
  if (!cut || !(/^\d+$/.test(cut[1]) || (GROUPED.test(cut[1]) && !cut[1].includes(cut[2])))) return undefined
  return Number(`${cut[1].replace(/\D/g, '')}.${cut[3]}`)
}

/** 已经存着的金额放进输入框里的写法 */
export function moneyInputText(value: number | undefined | null, currency?: string): string {
  if (value == null || !Number.isFinite(value)) return ''
  if (!Number.isInteger(value) || !NO_DECIMALS.has(code(currency))) return String(value)
  return String(value).replace(/\B(?=(\d{3})+$)/g, code(currency) === 'VND' ? '.' : ',')
}

/** saved：框里原来那个已存的数。没改过就原样返回，再怪的数也不会因为重存而变 */
export function parseMoneyInput(text: string | undefined | null, currency?: string, saved?: number | null): MoneyInput {
  const raw = String(text ?? '').trim()
  if (!raw) return { state: 'empty' }
  if (saved != null && raw === moneyInputText(saved, currency)) return { state: 'ok', value: saved }
  const value = parse(raw, currency)
  return value == null || !Number.isSafeInteger(Math.floor(value)) ? { state: 'bad' } : { state: 'ok', value }
}

/** 数字按币种的习惯分组，小数原样留着（「= 150.000₫」里的 150.000） */
export function moneyNumberText(value: number, currency?: string): string {
  return value.toLocaleString(code(currency) === 'VND' ? 'vi-VN' : 'en-US', { maximumFractionDigits: 6 })
}

export type LowMoney = { kind: 'usual' | 'price'; than: number } | { kind: 'zeros' }

const OTHERS_MIN = 3
/** 不到平时的 1/10、或不到售价的 2%：多半少打了 0。真实店铺里正常的成本都在这两条线上面 */
const USUAL_SHARE = 0.1
const PRICE_SHARE = 0.02

export function medianOf(values: Array<number | undefined | null>): number | undefined {
  const list = values.filter((value): value is number => value != null && value > 0).sort((a, b) => a - b)
  if (!list.length) return undefined
  const mid = list.length >> 1
  return list.length % 2 ? list[mid] : (list[mid - 1]! + list[mid]!) / 2
}

/** 是不是明显偏小。others：同一个店别的商品填的；price：这个商品的售价。0 不提醒（能填 0 的地方就是真的不花钱） */
export function lowMoney(value: number | undefined, input: { others?: Array<number | undefined | null>; price?: number; currency?: string }): LowMoney | null {
  if (value == null || !(value > 0)) return null
  const others = (input.others || []).filter((item) => item != null && item > 0)
  const usual = others.length >= OTHERS_MIN ? medianOf(others) : undefined
  if (usual && value < usual * USUAL_SHARE) return { kind: 'usual', than: usual }
  if (input.price && value < input.price * PRICE_SHARE) return { kind: 'price', than: input.price }
  return BIG_NUMBERS.has(code(input.currency)) && value < 1000 ? { kind: 'zeros' } : null
}
