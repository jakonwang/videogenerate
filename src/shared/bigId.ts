/** 平台的 18、19 位编号比 JS 数字能精确表示的大：直接 JSON.parse 会把末几位四舍五入 */

const TOKEN = /"[^"\\]*(?:\\[\s\S][^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g

/** 和 JSON.parse 一样，只是装不下的大整数按文本读，一位不丢 */
export function parseBigIdJson(text: string): any {
  if (!/\d{16}/.test(text)) return JSON.parse(text)
  return JSON.parse(text.replace(TOKEN, (token) => (/^-?\d{16,}$/.test(token) && !Number.isSafeInteger(Number(token)) ? `"${token}"` : token)))
}

/** 以前存下来的编号已经被取整：两边都按同样的办法取整才对得上 */
export const looseId = (id: string) => (/^\d{16,}$/.test(id) ? String(Number(id)) : id)

/** 看着像被取整过的（真编号碰巧也长这样的约占百分之一） */
export const looksRounded = (id?: string) => Boolean(id && /^\d{16,}$/.test(id) && !Number.isSafeInteger(Number(id)) && looseId(id) === id)

/** 取整过的编号 → 真编号。对出多个就不认，对不上也不认，都原样返回 */
export function idRestorer(known: Iterable<string>): (id: string) => string {
  const index = new Map<string, string | null>()
  for (const id of known) {
    const key = looseId(id)
    const seen = index.get(key)
    index.set(key, seen === undefined || seen === id ? id : null)
  }
  return (id) => (looksRounded(id) && index.get(id)) || id
}
