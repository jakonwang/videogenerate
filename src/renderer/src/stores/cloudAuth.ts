import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { CloudFeature } from '../../../shared/cloud/types'
import { clearPageCache } from '@/lib/pageCache'
import { accessKey, accessOf, teamAccess } from '@/lib/teamAccess'

export type CloudLicenseStatus = Awaited<ReturnType<typeof window.api.cloud.getStatus>>

/** 路由 → 功能模块。套餐 features 不包含时，进入该页面会被引导到会员页 */
const ROUTE_FEATURES: Array<{ prefix: string; feature: CloudFeature }> = [
  { prefix: '/clone', feature: 'clone' },
  { prefix: '/clone-old', feature: 'clone' },
  { prefix: '/story', feature: 'clone' },
  { prefix: '/production', feature: 'production' },
  { prefix: '/models', feature: 'models' },
  { prefix: '/asset-library', feature: 'asset-library' },
  { prefix: '/product-research', feature: 'product-research' },
  { prefix: '/plugins/tiktok-gmv-max-optimizer', feature: 'gmv-max' },
  { prefix: '/plugins/tiktok-creator-hub', feature: 'creator-hub' },
  { prefix: '/plugins', feature: 'plugins' },
]

export function featureForPath(path: string): CloudFeature | null {
  return ROUTE_FEATURES.find((item) => path === item.prefix || path.startsWith(`${item.prefix}/`) || path.startsWith(`${item.prefix}?`))?.feature ?? null
}

export const useCloudAuthStore = defineStore('cloudAuth', () => {
  const status = ref<CloudLicenseStatus | null>(null)
  let unsubscribe: (() => void) | null = null
  let loading: Promise<CloudLicenseStatus> | null = null

  /** 换了人、成员的权限变了：页面记着的旧内容清掉，别让他看到不该看的 */
  let identity: string | null = null
  function apply(next: CloudLicenseStatus) {
    const access = accessOf(next.team)
    const now = `${next.dataUserId ?? ''}|${accessKey(access)}`
    if (identity !== null && identity !== now) clearPageCache()
    identity = now
    teamAccess.value = access
    status.value = next
  }

  async function ensureLoaded(): Promise<CloudLicenseStatus> {
    if (status.value) return status.value
    loading ??= window.api.cloud.getStatus().then((value) => {
      apply(value)
      unsubscribe ??= window.api.cloud.onStatusChanged(apply)
      return value
    }).catch((error) => {
      // 失败不要缓存，否则之后每次切换页面都拿到同一个失败结果
      loading = null
      throw error
    })
    return loading
  }

  async function refresh() {
    const next = await window.api.cloud.refresh()
    apply(next)
    return next
  }

  const setStatus = apply

  function hasFeature(feature: CloudFeature | null): boolean {
    const s = status.value
    if (!s || s.mode === 'off' || !feature) return true
    if (s.disabledFeatures?.includes(feature)) return false
    return s.licensed && (s.features.includes('*') || s.features.includes(feature))
  }

  const enforced = computed(() => status.value?.mode === 'enforced')
  const licensed = computed(() => Boolean(status.value?.licensed))

  return { status, enforced, licensed, ensureLoaded, refresh, setStatus, hasFeature }
})
