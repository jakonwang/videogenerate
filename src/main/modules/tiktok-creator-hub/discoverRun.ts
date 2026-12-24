import type { CreatorHubPoolCreator } from '../../../shared/creatorHub'
import type { DiscoverCursor, parseDiscoverPage } from './discoverParser'

type Page = ReturnType<typeof parseDiscoverPage>

/**
 * 找达人：一页页读，读一页存一页。
 * 中途读不下去（登录过期、网页打不开、排队时取消）：已经读到的留着，stopped 说明为什么没读完；一页都没读到才报错。
 */
export async function readDiscoverPages(input: {
  pages: number
  read: (cursor: DiscoverCursor, index: number) => Promise<Page>
  save: (rows: CreatorHubPoolCreator[]) => { added: number; updated: number }
}) {
  const seen = new Set<string>()
  const result = { fetched: 0, added: 0, updated: 0, pages: 0, hasMore: false, stopped: undefined as string | undefined }
  let cursor: DiscoverCursor | undefined = { page: 0 }
  try {
    for (let index = 0; index < input.pages && cursor; index += 1) {
      const page: Page = await input.read(cursor, index)
      // 平台换页时会带上前面出现过的人：只算一次；同一页里重复的留后一个
      const rows = [...new Map(page.rows.map((row) => [row.id, row])).values()].filter((row) => !seen.has(row.id))
      if (rows.length) {
        const saved = input.save(rows)
        result.added += saved.added
        result.updated += saved.updated
      }
      rows.forEach((row) => seen.add(row.id))
      result.fetched = seen.size
      result.pages += 1
      result.hasMore = page.hasMore
      cursor = page.rows.length ? page.cursor : undefined
    }
  } catch (error) {
    if (!result.fetched) throw error
    result.stopped = String((error as Error)?.message || error)
    result.hasMore = true
  }
  return result
}

/**
 * 数据罗盘的列表（达人数据、视频）读完了没有。平台偶尔会在中间某页少给一两行，
 * 所以「这页没满」不算读完：没有新的行了，或者已经翻过平台给的总数，才停。
 */
export function compassLastPage(input: { page: number; pageSize: number; got: number; fresh: number; total?: number }) {
  return !input.fresh || (input.total != null && input.page * input.pageSize >= input.total && input.got < input.pageSize)
}
