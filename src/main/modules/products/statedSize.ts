import { codeFromTitle, normalizeProductCode } from '../../../shared/productCode'
import { cleanSizeMm, parseSizeMm } from '../../../shared/productSize'
import type { ViralKind } from '../../../shared/viralKinds'
import { viralSizeText } from '../../../shared/viralShoot'
import type { StoreProductRow } from '../../../shared/storeProducts'
import type { Product } from './types'

/**
 * 商品资料里写明的大小（毫米）：耳环 = 单只从上到下，项链 = 吊坠，手链脚链 = 最大的装饰，戒指 = 戒面。
 * range：同一个款写了几个不同尺寸，不知道拍的是哪个，只能当范围用，不当准数。
 */
export type StatedSize = { mm: number; range?: undefined } | { mm?: undefined; range: [number, number] }

const LATIN = '\\p{Script=Latin}'
const UNIT = `(?:(?:mm|cm|ly|li|mi[lm]+i?met(?:er|re)?s?|[xc]entimet(?:er|re)?s?)(?!${LATIN})|毫米|厘米|公分)`
const NUM = '\\d+(?:[.,]\\d+)?'
/** 6mm、1,5 cm、10x15mm、3-4mm、3/4/5mm；款号（A-6mm）不算 */
const SIZE = new RegExp(`(?<![\\d.,])(?<!(?:^|[^\\p{L}])\\p{L}{1,3}-)${NUM}(?:\\s*${UNIT}?\\s*(?:[-–—~/x×*至到]|to(?!\\p{L})|đến)\\s*${NUM})*\\s*${UNIT}`, 'gu')
const PART = new RegExp(`(${NUM})\\s*(${UNIT})?`, 'gu')
/** 40+5cm：链长加尾链 */
const CHAIN_LENGTH = new RegExp(`${NUM}\\s*${UNIT}?\\s*\\+\\s*${NUM}\\s*${UNIT}`, 'gu')
const isCm = (unit: string) => /^(cm|[xc]entimet|厘米|公分)/.test(unit)

const word = (list: string) => `(?<!\\p{L})(?:${list})(?!\\p{L})`
/** 量的不是商品主体：耳针、粗细、包装、链子、手围 */
const NOT_BODY = new RegExp(`${word('kim(?! cương| bạc)|chân(?! bạc)|trụ|thanh xỏ|post|needle|pin|bar|gauge|dày|độ dày|thick(?:ness)?|hộp|túi|box|pouch|móc|hook|clasp|kho[áa]|khóa|cổ tay|wrist|chu vi|circumference|ngón|finger')}|针|杆|厚|粗|盒|袋|扣|周长|手围|指围`, 'u')
const LENGTH = new RegExp(`${word('dài|cao|length|long|height|tall')}|长|高`, 'u')
const WIDTH = new RegExp(`${word('rộng|ngang|width|wide')}|宽`, 'u')
const PENDANT = new RegExp(`${word('(?<!khuôn |gương )mặt|pendant|charm')}|吊坠|坠子|主花`, 'u')
const STONE = new RegExp(`${word('(?<!(?:đính|nạm|gắn) )(?:ngọc trai|ngọc|đá|hạt|bi|pearls?|stones?|beads?|zircon)')}|珍珠|珠|锆石|钻`, 'u')
const FACE = new RegExp(`${word('mặt|(?<!(?:đính|nạm|gắn) )đá|stone|face')}|戒面|主石`, 'u')
const STUD = new RegExp(`${word('đinh|nụ|sụn|studs?')}|耳钉|耳骨`, 'u')

/** 挂绳上写明是挂件的；「charm điện thoại」是整条挂绳的叫法，不是挂件 */
const STRAP_CHARM = /挂件|挂坠|挂饰|liontin/u
const STRAP_NAME = /charm\s*(?:điện\s*thoại|đt)|phone\s*charms?/gu
const LABELS = [NOT_BODY, LENGTH, WIDTH, PENDANT, STONE, FACE]
const BREAK = /[,;|()[\]/、，。]/

const labelled = (kind: ViralKind, text: string) => LABELS.some((label) => label.test(text)) || (kind === 'phone_strap' && STRAP_CHARM.test(text))

/** 这个尺寸说的是不是要拍的主体，越大越准；0 = 不是 */
function rank(kind: ViralKind, near: string, all: string) {
  if (NOT_BODY.test(near)) return 0
  if (kind === 'earring') {
    if (LENGTH.test(near)) return 3
    // 珍珠 8mm 只是吊着的一颗；耳钉整个就是这颗
    if (WIDTH.test(near) || (STONE.test(near) && !STUD.test(all))) return 0
    return 2
  }
  // 其他品类没说量的是哪里，多半是链长、链粗、戒围，不能当吊坠和戒面
  if (kind === 'ring') return FACE.test(near) ? 2 : 0
  if (kind === 'phone_strap') {
    // 只认写明是挂件的：珠子、整条多长都不是
    const own = near.replace(STRAP_NAME, ' ')
    return (PENDANT.test(own) || STRAP_CHARM.test(own)) && !STONE.test(own) ? 3 : 0
  }
  if (kind === 'other') return 0
  if (PENDANT.test(near)) return 3
  return kind !== 'necklace' && STONE.test(near) ? 2 : 0
}

/** 从标题、规格名里读主体尺寸（越南语、英语、中文） */
export function readStatedSize(kind: ViralKind, texts: string[]): StatedSize | undefined {
  const found: Array<{ rank: number; mm: number }> = []
  for (const raw of texts) {
    const text = String(raw || '').normalize('NFKC').toLowerCase().replace(CHAIN_LENGTH, ';')
    let from = 0
    for (const match of text.matchAll(SIZE)) {
      const end = match.index + match[0].length
      // 只看紧挨着这个数的词，隔着标点的不算
const before = text.slice(Math.max(from, match.index - 24), match.index).split(BREAK).pop()!
      const after = text.slice(end, end + 12).split(/\d/)[0]!.split(BREAK)[0]!
      const near = labelled(kind, before) ? before : after
      from = end
      const level = rank(kind, near, text)
      if (!level) continue
      const parts = [...match[0].matchAll(PART)]
      const lastUnit = parts[parts.length - 1]![2] || ''
      const values = parts.map((part) => Number(part[1]!.replace(',', '.')) * (isCm(part[2] || lastUnit) ? 10 : 1))
      const low = Math.min(...values)
      const high = Math.max(...values)
      if (/[x×*]/.test(match[0])) found.push({ rank: level, mm: high })
      else if (!match[0].includes('/') && high <= low * 1.5) found.push({ rank: level, mm: (low + high) / 2 })
      else found.push(...values.map((mm) => ({ rank: level, mm })))
    }
  }
  // 大得离谱的先丢；太小的（2mm）留着，它说明这款有几个尺寸
  const sane = found.filter((item) => item.mm >= 1 && (item.mm < 3 || cleanSizeMm(kind, item.mm)))
  const best = Math.max(0, ...sane.map((item) => item.rank))
  const values = sane.filter((item) => item.rank === best).map((item) => item.mm)
  if (!values.length) return undefined
  const low = Math.min(...values)
  const high = Math.max(...values)
  if (high <= low * 1.15) {
    const mm = cleanSizeMm(kind, (low + high) / 2)
    return mm ? { mm } : undefined
  }
  return { range: [Math.max(3, Math.round(low)), Math.max(3, Math.round(high))] }
}

/** 没写明量哪里的才拿来当主体大小；写着是珠子、耳针、链粗的先去掉（「珠子8mm」不是吊坠 8mm） */
function withoutOtherParts(kind: ViralKind, text: string) {
  const low = text.normalize('NFKC').toLowerCase()
  let from = 0
  return low.replace(SIZE, (size, ...rest) => {
    const index = rest.find((value): value is number => typeof value === 'number')!
    const end = index + size.length
    const before = low.slice(Math.max(from, index - 24), index).split(BREAK).pop()!
    const after = low.slice(end, end + 12).split(/\d/)[0]!.split(BREAK)[0]!
    const near = labelled(kind, before) ? before : after
    from = end
    const stone = STONE.test(near) && (kind === 'other' || (kind === 'necklace' && !PENDANT.test(near)))
    return NOT_BODY.test(near) || stone || (kind === 'other' && PENDANT.test(near)) ? ' ' : size
  })
}

export type SizeRow = Pick<StoreProductRow, 'id' | 'title' | 'status' | 'conflict' | 'codes' | 'skus'>

/** 店铺商品里能用来认尺寸的文字：款号对不上、标题写着别的款号的整条不用；一条链接卖几个款的只看这个款的规格 */
export function sizeTexts(code: string, rows: SizeRow[]): string[] {
  const own = normalizeProductCode(code)
  if (!own) return []
  return rows.flatMap((row) => {
    const titled = codeFromTitle(row.title)
    if (row.status === 'draft' || row.conflict || (titled && titled !== own)) return []
    const single = row.codes.length <= 1
    return [
      ...(single || titled ? [row.title] : []),
      ...row.skus.filter((sku) => single || normalizeProductCode(sku.code) === own).map((sku) => sku.name),
    ]
  })
}

async function storeRows(product: Product, code: string): Promise<SizeRow[]> {
  const { storeProductsService } = await import('../store-products/service')
  const ids = product.tiktokProductIds || []
  const rows = [...(ids.length ? await storeProductsService.byProductIds(ids) : []), ...(code ? await storeProductsService.style(code) : [])]
  return [...new Map(rows.map((row) => [row.id, row])).values()]
}
let readRows: typeof storeRows = storeRows
export const setStatedSizeRowsForTest = (next?: typeof storeRows) => void (readRows = next || storeRows)

/** 你填的 > 店铺标题和规格写的 > 商品名、备注写的。只读，不往商品库里写 */
export async function statedSize(kind: ViralKind, product: Product): Promise<StatedSize | undefined> {
  const filled = cleanSizeMm(kind, product.realSizeMm)
  if (filled) return { mm: filled }
  const code = String(product.code || product.name || '')
  // 店铺资料读不到不影响出片，按原来的办法来
  const store = readStatedSize(kind, sizeTexts(code, await readRows(product, code).catch(() => [])))
  if (store) return store
  const own = [product.name, product.remark].map((value) => String(value ?? '').trim())
  const read = readStatedSize(kind, own)
  if (read) return read
  // 挂绳没写明挂件多大，就不猜
  if (kind === 'phone_strap') return undefined
  const text = own.join('; ').replace(CHAIN_LENGTH, ';')
  const mm = parseSizeMm(kind, kind === 'earring' ? text : withoutOtherParts(kind, viralSizeText(text)))
  return mm ? { mm } : undefined
}

/** 店铺标题、规格名加上商品名，认男款女款用。店铺资料读不到就只看商品名 */
export async function productTitles(product: Product): Promise<string[]> {
  const code = String(product.code || product.name || '')
  return [product.name, ...sizeTexts(code, await readRows(product, code).catch(() => []))].map((value) => String(value ?? ''))
}

/** 只知道有几个尺寸时，量出来、估出来的不能超出这个范围 */
export const withinStated = (mm: number | undefined, stated?: StatedSize) => (mm && stated?.range ? Math.min(stated.range[1], Math.max(stated.range[0], mm)) : mm)
