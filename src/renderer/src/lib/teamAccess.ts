import { shallowRef } from 'vue'
import { canFeature, canSwitch, TEAM_FEATURES, type TeamAccess, type TeamCheck, type TeamFeature, type TeamSwitch } from '../../../shared/cloud/team'
import { relayAllows, relayChannel, type RelayNamespace } from '../../../shared/cloud/relay'
import { checkIpc } from '../../../shared/cloud/teamRules'

/**
 * 登录的成员能看哪些页面：电脑端和网页 / 手机共用这一份（地址两边都列）。
 * 这里只管菜单、入口和页面显示什么；真正的检查在云端和店主电脑上。店主 access = null，什么都不拦。
 */
export const teamAccess = shallowRef<TeamAccess | null>(null)

/** 权限有没有变（成员换了角色、店铺、开关）：变了要清掉页面记着的旧内容 */
export const accessKey = (access: TeamAccess | null) =>
  access ? JSON.stringify([access.memberId, access.roleId, access.manageMembers, TEAM_FEATURES.map((f) => access.features[f]), [...access.switches].sort(), access.shops?.map((shop) => shop.key).sort() ?? null]) : ''

/** 云端状态里的 team：电脑端给的可能是 { access, dataUserId }，也可能直接是权限 */
export function accessOf(team: unknown): TeamAccess | null {
  if (!team || typeof team !== 'object') return null
  const value = ('access' in team ? (team as { access: unknown }).access : team) as TeamAccess | null
  return value && typeof value === 'object' && value.features ? value : null
}

/** 店铺和广告授权、密钥、会员、自动运行总开关、换电脑：只有店主 */
export const isOwner = () => !teamAccess.value
export const canManageTeam = () => !teamAccess.value || teamAccess.value.manageMembers
export const may = (feature: TeamFeature, level: 'view' | 'edit' = 'view') => canFeature(teamAccess.value, feature, level)
export const has = (name: TeamSwitch) => canSwitch(teamAccess.value, name)

/** `命名空间.方法`，和 window.api 一样写，如 'tiktokGmvMax.getLiveBoard' */
export type ApiCall = `${string}.${string}`
/** 这个接口他能不能用，和云端、店主电脑查的是同一张规则表：限定店铺、看不到利润时哪些还不能用，一律问这里，不另写名单 */
export function checkCall(call: ApiCall, access: TeamAccess | null = teamAccess.value): TeamCheck {
  if (!access) return { ok: true }
  const cut = call.indexOf('.')
  const ns = call.slice(0, cut)
  const method = call.slice(cut + 1)
  return checkIpc(access, relayAllows(ns, method) ? relayChannel(ns as RelayNamespace, method) : `${ns === 'liveAccounts' ? 'plugin:liveAccounts' : ns}:${method}`)
}
export const can = (call: ApiCall) => checkCall(call).ok
/** 换成全部店铺就能用 = 是因为只负责部分店铺 */
export const shopsBlocked = (call: ApiCall, access: TeamAccess | null = teamAccess.value) => Boolean(access?.shops) && checkCall(call, { ...access!, shops: null }).ok

export type PageNeed = { /** 整页靠它的接口：限定店铺或看不到利润的人用不了，这页就不给。给几个 = 有一个能用就给（页面里再各自判断） */ main?: ApiCall | ApiCall[]; owner?: true; features?: TeamFeature[]; level?: 'edit'; switch?: TeamSwitch }
const EVERYONE: PageNeed = {}
const need = (...features: TeamFeature[]): PageNeed => ({ features })

/** 前缀匹配，越长的越优先。新加页面要在这里登记，没登记的成员打不开 */
const PAGES: Array<[need: PageNeed, ...paths: string[]]> = [
  [EVERYONE, '/', '/home', '/login', '/auth', '/settings', '/me', '/password', '/create'], // 手机「创作」是全部功能的目录，里面只列有权限的
  // AI 制片人能做的事太多，看不出一句话会动到什么，只给店主
  [{ owner: true }, '/billing', '/membership', '/producer'],
  [{ switch: 'approve', main: 'contentHub.aiManagerState' }, '/ai-manager'],
  [{ switch: 'approve' }, '/inbox', '/review'],
  [{ features: ['create', 'products'], level: 'edit' }, '/brand'],
  [need('research'), '/product-research', '/research', '/products', '/library'],
  [need('create'),
    '/works', '/assets', '/asset-library', '/models', '/library/models', '/photo-models', '/scenes', '/templates', '/tasks',
    '/clone', '/clone-old', '/story', '/production', '/image-to-video', '/creative', '/muse', '/frame-scene', '/garment-studio', '/scene-swap', '/live-slicer', '/tools',
    '/product-images', '/product-replace', '/product-watermark',
    '/plugins/live-photo-generator', '/plugins/tiktok-creative-studio', '/plugins/muse-creative-studio', '/plugins/product-image-materials', '/plugins/product-replacement',
    '/plugins/product-watermark', '/plugins/video-parser-download', '/plugins/video-batch-watermark', '/plugins/video-batch-subtitle'],
  [{ ...need('create'), main: 'mixStudio.insights' }, '/production/mix/insights'],
  [need('publish'), '/publish'],
  [need('products'), '/launch', '/listings', '/plugins/tiktok-listing-helper'],
  [need('ads'), '/gmv', '/plugins/tiktok-gmv-max-optimizer'],
  [need('creators'), '/creators', '/plugins/tiktok-creator-hub'],
  [need('business'), '/shops', '/sales', '/plugins/seller-inventory', '/plugins/dianxiaomi-inventory'],
  [{ ...need('business'), main: 'contentHub.insights' }, '/insights'],
  // 全部直播要看得到利润；自己的直播号从「店铺」搬过来的，有经营权限就能看
  [{ ...need('business'), main: ['tiktokGmvMax.getLiveBoard', 'liveAccounts.overview'] }, '/insights-live'],
  // 工具箱、手机「经营」：里面分属几个功能，有一个就能进，里面的入口再各自判断
  [need('create'), '/plugins', '/toolbox'],
  [need('business', 'creators', 'ads'), '/business'],
]
const BY_PATH = new Map(PAGES.flatMap(([rule, ...paths]) => paths.map((path) => [path, rule] as const)))
/** 同一个地址、不同标签属于不同功能 */
const BY_TAB: Record<string, Record<string, PageNeed>> = {
  '/library': { models: need('create') },
  '/business': { insights: { ...need('business'), main: 'contentHub.insights' }, shops: need('business'), goods: need('business', 'products'), creators: need('creators'), gmv: need('ads') },
}

/** 没登记返回 null */
export function pageNeed(to: string): PageNeed | null {
  const [path = '', search = ''] = to.replace(/#.*$/, '').split('?')
  const tab = BY_TAB[path]?.[new URLSearchParams(search).get('tab') || '']
  if (tab) return tab
  for (let at = path.length > 1 ? path.replace(/\/+$/, '') : path; at; at = at.slice(0, at.lastIndexOf('/'))) {
    const rule = BY_PATH.get(at)
    if (rule) return rule
  }
  return null
}

export type PageDenied = { kind: 'owner' } | { kind: 'closed' } | { kind: 'feature'; feature: TeamFeature; level: 'view' | 'edit' } | { kind: 'switch'; name: TeamSwitch } | { kind: 'shops' }
export function pageDenied(to: string, access: TeamAccess | null = teamAccess.value): PageDenied | null {
  if (!access) return null
  const rule = pageNeed(to)
  if (!rule) return { kind: 'closed' }
  if (rule.owner) return { kind: 'owner' }
  const level = rule.level ?? 'view'
  if (rule.features && !rule.features.some((feature) => canFeature(access, feature, level))) return { kind: 'feature', feature: rule.features[0]!, level }
  if (rule.switch && !canSwitch(access, rule.switch)) return { kind: 'switch', name: rule.switch }
  const calls = rule.main ? [rule.main].flat() : []
  const first = calls[0] ? checkCall(calls[0], access) : null
  if (first && !first.ok && !calls.some((call) => checkCall(call, access).ok)) return first.missing ? { kind: 'switch', name: first.missing } : shopsBlocked(calls[0]!, access) ? { kind: 'shops' } : { kind: 'closed' }
  return null
}
export const canOpen = (to: string) => !pageDenied(to)
