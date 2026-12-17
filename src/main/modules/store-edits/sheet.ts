import * as XLSX from 'xlsx'
import { columnOf, SHEET_COLUMNS, SHEET_HEADERS, type SheetColumn, type SheetLang, type SheetLine, type SheetOrigin } from '../../../shared/storeSheet'
import type { StoreProductRow } from '../../../shared/storeProducts'

/** 藏起来的那张表：导出时每个规格的原样，导回来时靠它认出改了哪些 */
const ORIGIN = '_klipmill'
const WIDTHS: Record<SheetColumn, number> = { shop: 20, code: 10, title: 62, sku: 22, sellerSku: 16, price: 14, currency: 7, stock: 13, promo: 11, status: 10, views: 16, sold: 14, productId: 23, skuId: 23 }
const SHEET_NAME: Record<SheetLang, string> = { zh: '商品', en: 'Products', vi: 'Sản phẩm' }
const STATUS: Record<SheetLang, Record<string, string>> = {
  zh: { live: '在售', review: '审核中', off: '已下架' },
  en: { live: 'Live', review: 'In review', off: 'Deactivated' },
  vi: { live: 'Đang bán', review: 'Đang duyệt', off: 'Ngừng bán' },
}
/** 编号有 19 位，当数字存会丢掉后几位 */
const asText = (value: string): XLSX.CellObject => ({ t: 's', v: value, z: '@' })

export function writeStoreSheet(products: StoreProductRow[], lang: SheetLang): Buffer {
  const rows: unknown[][] = [SHEET_COLUMNS.map((key) => SHEET_HEADERS[lang][key])]
  const origins: unknown[][] = [['id', 'skuId', 'title', 'price', 'stock']]
  for (const product of products) {
    for (const sku of product.skus) {
      const cells: Record<SheetColumn, unknown> = {
        shop: product.shopName, code: product.codes.join(' '), title: asText(product.title), sku: asText(sku.name), sellerSku: asText(sku.code), price: sku.price ?? null, currency: product.currency || 'VND', stock: sku.stock,
        promo: sku.promo ?? null, status: STATUS[lang][product.status] || '', views: product.views, sold: product.sold, productId: asText(product.productId), skuId: asText(sku.skuId),
      }
      rows.push(SHEET_COLUMNS.map((key) => cells[key]))
      origins.push([asText(product.id), asText(sku.skuId), asText(product.title), sku.price ?? null, sku.stock])
    }
  }
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  sheet['!cols'] = SHEET_COLUMNS.map((key) => ({ wch: WIDTHS[key] }))
  sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: SHEET_COLUMNS.length - 1 } }) }
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, SHEET_NAME[lang])
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(origins), ORIGIN)
  book.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 1 }] }
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer
}

const textOf = (value: unknown) => String(value ?? '').trim()
const rowsOf = (sheet: XLSX.WorkSheet) => XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, blankrows: true }) as unknown[][]

export function readStoreSheet(data: Buffer): { lines: SheetLine[]; origins: SheetOrigin[] } {
  let book: XLSX.WorkBook
  try { book = XLSX.read(data, { type: 'buffer' }) } catch { throw new Error('这个文件打不开，请用从这里导出的 Excel') }
  const hidden = book.Sheets[ORIGIN]
  if (!hidden) throw new Error('这个文件不是从这里导出的。先点「导出 Excel」，在导出的文件里改，再导进来')
  const origins = rowsOf(hidden).slice(1).filter((row) => row?.[0]).map((row): SheetOrigin => ({ id: textOf(row[0]), skuId: textOf(row[1]), title: textOf(row[2]), price: typeof row[3] === 'number' ? row[3] : undefined, stock: Number(row[4]) || 0 }))
  for (const name of book.SheetNames) {
    if (name === ORIGIN) continue
    const rows = rowsOf(book.Sheets[name])
    // 上面可能插了几行说明
    const top = rows.findIndex((row) => row?.some((cell) => columnOf(cell) === 'productId'))
    if (top < 0) continue
    const at = new Map<SheetColumn, number>()
    rows[top].forEach((cell, index) => {
      const key = columnOf(cell)
      if (key && !at.has(key)) at.set(key, index)
    })
    if (!at.has('skuId')) throw new Error('文件里少了「规格编号」这一列，认不出是哪个规格。重新导出一份再改')
    const first = XLSX.utils.decode_range(book.Sheets[name]['!ref'] || 'A1').s.r
    const cell = (row: unknown[], key: SheetColumn) => (at.has(key) ? row[at.get(key)!] : undefined)
    const lines = rows.slice(top + 1).flatMap((row, index): SheetLine[] => (row?.length ? [{ line: first + top + index + 2, productId: textOf(cell(row, 'productId')), skuId: textOf(cell(row, 'skuId')), title: cell(row, 'title'), price: cell(row, 'price'), stock: cell(row, 'stock') }] : []))
    return { lines, origins }
  }
  throw new Error('文件里少了「商品编号」这一列，认不出是哪个商品。重新导出一份再改')
}
