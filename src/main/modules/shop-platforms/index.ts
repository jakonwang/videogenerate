import type { ShopPlatformId } from '../../../shared/shopPlatform'
import { tiktokAdapter } from './tiktok'
import type { ShopPlatformAdapter } from './types'

const ADAPTERS: Partial<Record<ShopPlatformId, ShopPlatformAdapter>> = { tiktok: tiktokAdapter }

export function shopPlatform(id: ShopPlatformId): ShopPlatformAdapter {
  const adapter = ADAPTERS[id]
  if (!adapter) throw new Error(`SHOP_PLATFORM_NOT_SUPPORTED:${id}`)
  return adapter
}
export type { PlatformContext, ShopPlatformAdapter } from './types'
