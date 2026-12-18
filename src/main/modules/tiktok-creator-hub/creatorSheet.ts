// 达人名单的 Excel / CSV：导出写文件内容、导入读出账号列（纯函数，测试里直接用）
import * as XLSX from 'xlsx'
import { tokensTextFromTable, type CreatorHubExportInput } from '../../../shared/creatorHubFind'

/** 导出：表头 + 每行，返回要写进文件的内容（CSV 带 BOM，Excel 打开不乱码） */
export function creatorSheetContent(input: CreatorHubExportInput): { data: Buffer; count: number } {
  const table = [input.header, ...(input.rows || []).slice(0, 100_000)]
  const sheet = XLSX.utils.aoa_to_sheet(table)
  sheet['!cols'] = input.header.map((title) => ({ wch: Math.min(40, Math.max(10, String(title).length * 2)) }))
  if (input.format === 'csv') return { data: Buffer.from('﻿' + XLSX.utils.sheet_to_csv(sheet), 'utf8'), count: table.length - 1 }
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Creators')
  return { data: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer, count: table.length - 1 }
}

/** 导入：Excel / CSV 文件 → 里面像账号 / 链接 / ID 那一列的文字 */
export function creatorTokensFromFile(name: string, bytes: Uint8Array): string {
  if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error('CREATOR_HUB_IMPORT_FILE_BAD')
  let book: XLSX.WorkBook
  try {
    book = /\.csv$/i.test(name) ? XLSX.read(new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, ''), { type: 'string' }) : XLSX.read(bytes, { type: 'array' })
  } catch { throw new Error('CREATOR_HUB_IMPORT_FILE_BAD') }
  const sheet = book.Sheets[book.SheetNames[0]]
  if (!sheet) throw new Error('CREATOR_HUB_IMPORT_FILE_BAD')
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false, raw: false })
  const text = tokensTextFromTable(rows.slice(0, 5000))
  if (!text.trim()) throw new Error('CREATOR_HUB_IMPORT_FILE_NO_COLUMN')
  return text
}
