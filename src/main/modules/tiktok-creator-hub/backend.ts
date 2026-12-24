// 后台地址（纯函数，方便测试）。
// 平台正在把联盟中心（affiliate.tiktok.com）并进卖家中心（seller-xx.tiktok.com/affiliate/...），
// 两边是同一套页面和接口（/api/v1/oec/affiliate/...），登录也是同一个。

/** 打不开网页的原因是不是网络（断网、代理坏了）。页面自己跳走也会报 ERR_ABORTED，不算 */
export const isOffline = (error: unknown) => /ERR_(INTERNET|PROXY|TUNNEL|NAME_|CONNECTION|NETWORK|TIMED_OUT|ADDRESS|SOCKS|EMPTY_RESPONSE|DNS|SSL)/.test(String((error as Error)?.message || error))

export type Backend = 'affiliate' | 'seller'
export type ShopTarget = { id: string; region: string; shopId?: string }

const AFFILIATE_ORIGIN = 'https://affiliate.tiktok.com'
const SELLER_HOST_REGION: Record<string, string> = { GB: 'uk' }

export function sellerOrigin(region: string) {
  const code = (region || 'VN').toUpperCase()
  return `https://seller-${SELLER_HOST_REGION[code] || code.toLowerCase()}.tiktok.com`
}

export function otherBackend(backend: Backend): Backend {
  return backend === 'affiliate' ? 'seller' : 'affiliate'
}

/** 落到了哪个后台（登录页、错误页、别的页面都返回 null） */
export function backendOf(url: string): Backend | null {
  try {
    const parsed = new URL(url)
    if (/login|errorpage|account\/register/i.test(parsed.pathname)) return null
    if (parsed.host === 'affiliate.tiktok.com') return 'affiliate'
    if (/^seller(-[a-z]+)?\.tiktok\.com$/.test(parsed.host) && /^\/affiliate(\/|$)/.test(parsed.pathname)) return 'seller'
    return null
  } catch {
    return null
  }
}

export function isAffiliatePage(url: string) {
  return backendOf(url) !== null
}

export function backendUrl(target: ShopTarget, path: string, backend: Backend) {
  // The path may carry its own query (e.g. `affiliate/creator/detail?cid=...`).
  const [pathname, query = ''] = path.replace(/^\/+/, '').split('?')
  const params = new URLSearchParams(query)
  params.set('shop_region', (target.region || 'VN').toUpperCase())
  if (target.shopId) params.set('shop_id', target.shopId)
  const origin = backend === 'seller' ? sellerOrigin(target.region) : AFFILIATE_ORIGIN
  return `${origin}/${pathname}?${params.toString()}`
}
