/** 从哪个功能点进来的，花的钱就记在哪个功能上：在注册接口的地方统一包一层，不用每个功能各写一遍 */
import type { SpendFeature } from '../../../shared/spendLedger'
import { withSpendOwner } from './spendLog'

const FEATURES: Array<[RegExp, SpendFeature]> = [
  [/^viralShoot:/, 'viral'],
  [/^storyVideo:/, 'story'],
  [/^plugin:livePhoto:/, 'livephoto'],
  [/^clone:/, 'clone'],
  [/^(brandTemplates|listingDrafts):/, 'brand'],
  [/^(sceneSwap:|plugin:(productReplacement|productImageMaterials):)/, 'scene'],
  [/^(productLaunch|storeEdits|storeProducts):|^plugin:tiktokListing:/, 'launch'],
  [/^(mixStudio|mixPool|liveSlicer):/, 'mix'],
  [/^plugin:(tiktokCreative|museCreative|styleReference):/, 'creative'],
  [/^plugin:tiktokPublisher:/, 'publish'],
  [/^plugin:tiktokCreatorHub:/, 'creators'],
  [/^(productResearch|sourcingPick|shopBattle):/, 'research'],
  [/^plugin:tiktokGmvMax:/, 'ads'],
  [/^(contentHub:aiManager|agentOs:)/, 'manager'],
]

const idOf = (value: unknown) => (typeof value === 'string' && /^[\w-]{6,80}$/.test(value) ? value : '')
/** 旧版复刻每个接口都带项目编号：直接记到那一条片上 */
export function spendOwnerOf(channel: string, payload: unknown) {
  const feature = FEATURES.find(([words]) => words.test(channel))?.[1]
  if (!feature) return undefined
  const project = feature === 'clone' ? idOf((payload as { cloneProjectId?: unknown } | null)?.cloneProjectId) : ''
  return { feature, ...(project ? { job: `clone:${project}` } : {}) }
}

export function tagSpend<A extends any[], R>(channel: string, handler: (event: any, ...args: A) => R): (event: any, ...args: A) => R {
  if (!FEATURES.some(([words]) => words.test(channel))) return handler
  return (event, ...args) => withSpendOwner(spendOwnerOf(channel, args[0])!, () => handler(event, ...args))
}

/** 后台自己跑的旧版复刻：方法参数里有项目编号的，花的钱记到那条片上 */
export function ownCloneSpend<T extends object>(service: T): T {
  for (const [name, method] of Object.entries(service)) {
    if (typeof method !== 'function') continue
    ;(service as Record<string, unknown>)[name] = function (this: unknown, ...args: unknown[]) {
      const project = idOf((args[0] as { cloneProjectId?: unknown } | null)?.cloneProjectId)
      return project ? withSpendOwner({ job: `clone:${project}`, feature: 'clone' }, () => method.apply(this, args)) : method.apply(this, args)
    }
  }
  return service
}
