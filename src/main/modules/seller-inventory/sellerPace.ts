/**
 * 读商品详情要慢一点。2026-12-16 真实遇到：十几秒里连着读二十几个，TikTok 就要求拖滑块验证；
 * 后台窗口看不见，没人拖，请求就一直不回应，规格、图片全读不到。
 * 这里按店限速；真的要验证了就歇几分钟，不自动过验证，由用户打开商家后台自己拖。
 */
export const NEEDS_VERIFY = 'SELLER_NEEDS_VERIFY'
const PATHS = new Set(['/api/v1/product/local/product/get', '/api/v1/product/local/product/skus/list'])
/** 刚打开时可以快几个，之后每个隔这么久 */
const BURST = 6
const GAP_MS = 4_000
const REST_MS = 5 * 60_000

export function createPace(clock: () => number = Date.now, sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  const shops = new Map<string, { ready: number; restUntil: number }>()
  const of = (shopKey: string) => {
    let shop = shops.get(shopKey)
    if (!shop) shops.set(shopKey, (shop = { ready: -Infinity, restUntil: -Infinity }))
    return shop
  }
  const check = (shopKey: string) => { if (clock() < of(shopKey).restUntil) throw new Error(NEEDS_VERIFY) }
  return {
    /** 轮到它了再往下走 */
    async wait(shopKey: string, path: string) {
      if (!PATHS.has(path)) return
      check(shopKey)
      const shop = of(shopKey)
      const now = clock()
      shop.ready = Math.max(shop.ready, now - (BURST - 1) * GAP_MS)
      const at = shop.ready
      shop.ready += GAP_MS
      if (at > now) {
        await sleep(at - now)
        // 排队的时候别的请求碰到了验证
        check(shopKey)
      }
    },
    rest(shopKey: string) { of(shopKey).restUntil = clock() + REST_MS },
    /** 用户打开了商家后台，多半就是去拖滑块的 */
    clear(shopKey: string) { of(shopKey).restUntil = -Infinity },
  }
}

export const sellerPace = createPace()
