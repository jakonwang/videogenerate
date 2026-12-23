/**
 * 橱窗：TikTok 只让发「已经加进这个号橱窗」的商品。
 * CreatOK 的商品列表默认只列这个号现在能发的（--eligibility publishable），按商品编号搜一下就能事先知道。只读，不会替用户加橱窗。
 */
import { isGeelarkAccount } from '../../../shared/geelark'

export const isShowcaseRefusal = (error?: { message?: string } | null) => /added to Showcase can be published/i.test(error?.message || '')

type Page = (uid: string, options: { query?: string; pageSize: number }) => Promise<{ items: Array<{ id: string }> }>
const defaultPage: Page = async (uid, options) => (await import('./service')).creatokPublisherService.productsPage(uid, options)

const MIN = 60_000
const TIMEOUT_MS = 45_000
const seen = new Map<string, { until: number; value: boolean | undefined }>()

async function look(productId: string, uid: string, page: Page) {
  if ((await page(uid, { query: productId, pageSize: 20 })).items.some((item) => String(item.id) === productId)) return true
  // 整个列表都是空的，可能是没读到，不能当成「没有」
  return (await page(uid, { pageSize: 1 })).items.length ? false : undefined
}

/** 这个号现在能不能发这款：true 能、false 不能、undefined 没查成 */
export async function inShowcase(productId: string, uid: string, page: Page = defaultPage, now = Date.now()): Promise<boolean | undefined> {
  if (isGeelarkAccount(uid)) return undefined
  const key = `${uid}|${productId}`
  const known = seen.get(key)
  if (known && known.until > now) return known.value
  let timer: NodeJS.Timeout | undefined
  const value = await Promise.race([
    look(productId, uid, page).catch(() => undefined),
    new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), TIMEOUT_MS) }),
  ]).finally(() => clearTimeout(timer))
  // 有的隔 3 小时再看；没有的勤一点看，用户加好了能尽快接着发
  seen.set(key, { until: now + (value ? 180 : 15) * MIN, value })
  return value
}
