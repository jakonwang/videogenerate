/**
 * 读商品图片用的商家后台网页：开一次要好几秒，所以开着复用，两分钟没人用再关。
 * 一个店最多一个；同步和改商品用自己的，不走这里。
 */
import { isQueueCancelled, promotePage } from '../../lib/pageAsk'
import type { SiShop } from '../../../shared/sellerInventory'

type Page = { open: (path: string) => Promise<void>; api: (input: any) => Promise<unknown>; close: () => void; rest?: (onEvict: () => boolean) => void; wake?: () => void }
const IDLE_MS = 90_000

export function createSellerPages(create: (shop: SiShop) => Promise<Page>, idleMs = IDLE_MS) {
  type Entry = { page: Promise<Page>; users: number; timer?: ReturnType<typeof setTimeout> }
  const entries = new Map<string, Entry>()

  function drop(shopKey: string, entry: Entry) {
    clearTimeout(entry.timer)
    if (entries.get(shopKey) === entry) entries.delete(shopKey)
    void entry.page.then((page) => page.close()).catch(() => undefined)
  }
  function take(shop: SiShop) {
    let entry = entries.get(shop.shopKey)
    if (!entry) {
      entry = {
        users: 0,
        page: create(shop).then(async (page) => {
          try { await page.open('/product/manage') } catch (error) { page.close(); throw error }
          return page
        }),
      }
      entries.set(shop.shopKey, entry)
    }
    else promotePage(`seller:${shop.shopKey}`)
    clearTimeout(entry.timer)
    entry.users += 1
    return entry
  }

  return {
    async use<T>(shop: SiShop, work: (page: Page) => Promise<T>): Promise<T> {
      for (let attempt = 0; ; attempt += 1) {
        const entry = take(shop)
        try {
          const page = await entry.page
          page.wake?.()
          return await work(page)
        } catch (error) {
          // 网页卡住、被关掉或登录过期：扔掉，下次重新开
          const message = String((error as Error)?.message || error)
          const broken = /SELLER_API_HTTP_(0|-1)\b|SELLER_WINDOW_CLOSED|SELLER_API_BAD_JSON|destroyed/i.test(message)
          if (broken || /LOGIN/.test(message) || isQueueCancelled(error)) drop(shop.shopKey, entry)
          if (!broken || attempt) throw error
        } finally {
          entry.users -= 1
          if (!entry.users && entries.get(shop.shopKey) === entry) {
            entry.timer = setTimeout(() => drop(shop.shopKey, entry), idleMs)
            entry.timer.unref?.()
            // 别的事排队等网页时，这个闲着的先关
            void entry.page.then((page) => {
              if (entry.users || entries.get(shop.shopKey) !== entry) return
              page.rest?.(() => {
                if (entry.users) return false
                drop(shop.shopKey, entry)
                page.close()
                return true
              })
            }).catch(() => undefined)
          }
        }
      }
    },
    size: () => entries.size,
  }
}
