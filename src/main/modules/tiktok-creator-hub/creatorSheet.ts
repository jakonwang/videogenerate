// 达人名单的 Excel / CSV：导出写文件内容、导入读出账号列（纯函数，测试里直接用）
import * as XLSX from 'xlsx'
import { tokensTextFromTable, type CreatorHubExportInput } from '../../../shared/creatorHubFind'

/** 导出：表头 + 每行，返回要写进文件的内容（CSV 带 BOM，Excel 打开不乱码） */
export function creatorSheetContent(input: CreatorHubExportInput): { data: Buffer; count: number } {
  const csv = input.format === 'csv'
  // CSV 在 Excel 里打开时，以 = + - @ 开头的文字会被当公式算；前面加个 ' 就只是文字
  const plain = (value: string | number) => (csv && typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value)
  const table = [input.header, ...(input.rows || []).slice(0, 100_000)].map((row) => row.map(plain))
  const sheet = XLSX.utils.aoa_to_sheet(table)
  sheet['!cols'] = input.header.map((title) => ({ wch: Math.min(40, Math.max(10, String(title).length * 2)) }))
  if (csv) return { data: Buffer.from('﻿' + XLSX.utils.sheet_to_csv(sheet), 'utf8'), count: table.length - 1 }
  for (const [address, cell] of Object.entries(sheet)) if (!address.startsWith('!') && cell?.t === 'n') cell.z = '#,##0'
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Creators')
  return { data: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer, count: table.length - 1 }
}

/** CSV 可能是 UTF-8，也可能是 Excel「Unicode 文本」存的 UTF-16 */
function decodeText(bytes: Uint8Array) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  return new TextDecoder(encoding).decode(bytes).replace(/^\uFEFF/, '')
}

/** 达人 ID 有 19 位，Excel 里按数字存只留得住前 15 位，后面全变 0：这样的号不能拿去查 */
const roundedId = (cell: XLSX.CellObject) => (cell.t === 'n' && Math.abs(Number(cell.v)) > Number.MAX_SAFE_INTEGER) || /^\d([.,]\d+)?E\+1[4-9]$/i.test(String(cell.v ?? '').trim())

/** 导入：Excel / CSV 文件 → 里面像账号 / 链接 / ID 那一列的文字 */
export function creatorTokensFromFile(name: string, bytes: Uint8Array): string {
  if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error('CREATOR_HUB_IMPORT_FILE_BAD')
  let book: XLSX.WorkBook
  try {
    book = /\.csv$/i.test(name) ? XLSX.read(decodeText(bytes), { type: 'string', raw: true }) : XLSX.read(bytes, { type: 'array' })
  } catch { throw new Error('CREATOR_HUB_IMPORT_FILE_BAD') }
  if (!book.SheetNames.length) throw new Error('CREATOR_HUB_IMPORT_FILE_BAD')
  let rounded = false
  // 名单不一定在第一个工作表：挨个找，第一个找得到账号列的就用它
  for (const name of book.SheetNames) {
    const sheet = book.Sheets[name]
    if (!sheet) continue
    for (const [address, cell] of Object.entries(sheet)) if (!address.startsWith('!') && roundedId(cell)) { rounded = true; delete sheet[address] }
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false, raw: false })
      // 本软件导出的「名字 (@账号)」：取出里面的账号
      .map((row) => row.map((cell) => /\(@([A-Za-z0-9._]{2,24})\)\s*$/.exec(String(cell ?? ''))?.[1]?.replace(/^/, '@') ?? cell))
    const text = tokensTextFromTable(rows.slice(0, 100_000))
    if (text.trim()) return text
  }
  throw new Error(rounded ? 'CREATOR_HUB_IMPORT_FILE_ID_ROUNDED' : 'CREATOR_HUB_IMPORT_FILE_NO_COLUMN')
}
