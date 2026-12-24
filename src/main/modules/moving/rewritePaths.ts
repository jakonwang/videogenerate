/** 数据里记着文件的完整位置；换了数据目录后，把旧位置改成新的。原来怎么写（几层反斜杠、正斜杠、%5C）改完还怎么写 */
import type { openSqlite } from './packageFiles'

const ANY_SEP = String.raw`(?:\\+|/|%5C|%2F)`
/** 后面还连着名字就不是这个目录：.videogenerate2、.videogenerate.old 都不动 */
const BOUNDARY = String.raw`(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}_]|%(?!5C|2F|2[0236789C]|3[ABCDF]|0[AD]|5D|7D))`

const trimEnd = (path: string) => path.replace(/[\\/]+$/, '')
const escape = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
const encode = (text: string) => { try { return encodeURIComponent(text) } catch { return text } }

/** 每个字都可能是原样或 %XX */
const segment = (text: string) => [...text].map((char) => {
  const coded = encode(char)
  return coded === char ? escape(char) : `(?:${escape(char)}|${coded})`
}).join('')

export type Rewrite = ((text: string) => string) & {
  /** 旧位置里一段纯英文数字：没有它的内容不用细看 */
  needle: string
}

export function createPathRewrite(from: string, to: string): Rewrite {
  const old = trimEnd(from)
  const parts = old.split(/[\\/]+/).filter(Boolean)
  const next = trimEnd(to).split(to.startsWith('/') ? '/' : /[\\/]/)
  // Mac 和网络位置（\\nas\share）开头就是分隔符
  const head = /^[\\/]/.test(old) ? String.raw`(?<!(?<!\\)[\w.-])${ANY_SEP}${/^[\\/]{2}/.test(old) ? '{1,2}' : ''}` : ''
  const [last, ...front] = parts.map(segment).reverse()
  const pattern = new RegExp(`${head}${front.reverse().map((part) => part + ANY_SEP).join('')}${last}${BOUNDARY}`, 'giu')
  const seps = new RegExp(ANY_SEP, 'gi')
  const oldHasUpper = old !== old.toLowerCase()

  const rewrite = (text: string) => text.replace(pattern, (match: string, ...rest: unknown[]) => {
    const at = rest[rest.length - 2] as number
    const sep = match.match(seps)?.pop() || (/^[A-Z]:/i.test(old) ? '\\' : '/')
    const coded = sep[0] === '%' || /^[A-Z]%3A/i.test(match) || (sep === '/' && /file:\/{2,3}$/i.test(text.slice(Math.max(0, at - 8), at)))
    const plainColon = /^[A-Z]:/i.test(match)
    const path = next.map((part) => (!coded || (plainColon && /^[A-Z]:$/i.test(part)) ? part : encode(part))).join(sep)
    // 有的地方当编号用，统一存成小写；改完也得是小写才对得上
    return oldHasUpper && match === match.toLowerCase() ? path.toLowerCase() : path
  })
  const needle = parts.flatMap((part) => part.match(/[a-z0-9]{3,}/gi) || []).sort((a, b) => b.length - a.length)[0] || ''
  return Object.assign(rewrite, { needle })
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`
const BATCH = 50

/** 每张表一个事务；分批读，大库也不占多少内存 */
export async function rewriteSqlite(db: ReturnType<typeof openSqlite>, rewrite: Rewrite, pause: () => Promise<void>) {
  db.pragma('foreign_keys = OFF')
  const tables = db.pragma('table_list').filter((table: any) => table.schema === 'main' && table.type === 'table' && !table.name.startsWith('sqlite_'))
  for (const table of tables) {
    const name = quote(table.name)
    const columns = db.pragma(`table_info(${name})`) as Array<{ name: string; pk: number }>
    const hit = columns.map((column) => {
      const isText = `typeof(${quote(column.name)}) = 'text'`
      return rewrite.needle ? `(${isText} AND ${quote(column.name)} LIKE '%${rewrite.needle}%')` : isText
    }).join(' OR ')
    const picked = columns.map((column) => quote(column.name)).join(', ')
    const keys = table.wr ? columns.map((column, index) => ({ ...column, index })).filter((column) => column.pk) : []
    const where = table.wr ? keys.map((key) => `${quote(key.name)} IS ?`).join(' AND ') : '_rowid_ = ?'
    const updates = new Map<string, any>()
    // 改完撞上另一行（同一路径大小写不同）的先放着，最后再试一次，还撞就保留原样
    const update = (row: unknown[], id: unknown[]) => {
      const changed = row.flatMap((value, index) => {
        const next = typeof value === 'string' ? rewrite(value) : value
        return next === value ? [] : [{ index, next }]
      })
      if (!changed.length) return true
      const sets = changed.map((item) => `${quote(columns[item.index].name)} = ?`).join(', ')
      if (!updates.has(sets)) updates.set(sets, db.prepare(`UPDATE OR IGNORE ${name} SET ${sets} WHERE ${where}`))
      return updates.get(sets).run(...changed.map((item) => item.next), ...id).changes > 0
    }
    const again: unknown[][] = []

    db.exec('BEGIN IMMEDIATE')
    if (table.wr) {
      const ids = db.prepare(`SELECT ${keys.map((key) => quote(key.name)).join(', ')} FROM ${name} WHERE ${hit}`).raw().safeIntegers().all() as unknown[][]
      again.push(...ids)
    } else {
      const read = db.prepare(`SELECT _rowid_, ${picked} FROM ${name} WHERE _rowid_ > ? AND (${hit}) ORDER BY _rowid_ LIMIT ${BATCH}`).raw().safeIntegers()
      for (let after: unknown = -(2n ** 63n); ;) {
        const rows = read.all(after) as unknown[][]
        for (const [id, ...row] of rows) if (!update(row, [id])) again.push([id])
        if (rows.length < BATCH) break
        after = rows[rows.length - 1][0]
        await pause()
      }
    }
    const readOne = again.length ? db.prepare(`SELECT ${picked} FROM ${name} WHERE ${where}`).raw().safeIntegers() : null
    let left = again
    for (let round = 0; round < 2 && left.length; round += 1) {
      left = left.filter((id) => {
        const row = readOne.get(...id) as unknown[] | undefined
        return row && !update(row, id)
      })
      await pause()
    }
    db.exec('COMMIT')
    await pause()
  }
}
