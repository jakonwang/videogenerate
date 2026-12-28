/**
 * 成员在电脑端点的每一下都从这里过：先按规则表检查，限定店铺 / 看不到利润的再过滤参数和结果。
 * 没登记的一律拒绝。店主直接放行。
 */
import { checkIpc, ipcRule, relayKeyOfChannel } from '../../shared/cloud/teamRules'
import type { TeamAccess, TeamLogResult, TeamRelayActor } from '../../shared/cloud/team'
import { reachedCloud } from './teamRemote'

/** 没登录、身份没确认、要先改密码时也能用的：窗口按钮、登录、改自己的密码 */
const ALWAYS = new Set(['app:getPaths', 'app:getUiLocale', 'app:setUiLocale', 'app:getWebApiInfo', 'cloud:getStatus', 'cloud:refresh', 'cloud:login', 'cloud:register', 'cloud:logout', 'cloud:me', 'cloud:changePassword', 'cloud:getConfig', 'moving:getView', 'moving:quit'])
export const isAlwaysIpc = (channel: string) => channel.startsWith('window:') || ALWAYS.has(channel)
/** 权限由云端按登录的人检查，本机不用再拦 */
const isCloudChecked = (channel: string) => channel.startsWith('cloud:team')

/** 过滤在 modules/cloud-sync/teamScope.ts：和网页交给店主电脑代办时是同一套 */
export type TeamScope = {
  runScoped: (actor: TeamRelayActor, ns: any, method: string, args: any[], invoke: (...args: any[]) => any) => Promise<unknown>
}
export type TeamLogRow = { channel: string; result: TeamLogResult; reason?: string; shop?: string; at: number }

const text = (value: unknown) => String((value as Error)?.message ?? value ?? '').slice(0, 200)
/** 只传店铺编号，名字由云端按成员名下的店铺换 */
function shopOf(args: unknown[]) {
  for (const arg of args) {
    const row = arg && typeof arg === 'object' ? (arg as Record<string, unknown>) : null
    const key = row?.shopKey ?? row?.shopId ?? row?.storeKey ?? row?.storeId
    if (typeof key === 'string' && key) return key.slice(0, 120)
  }
  return undefined
}

export async function runMemberIpc(input: {
  access: TeamAccess
  channel: string
  args: unknown[]
  run: (args: unknown[]) => unknown
  scope: () => Promise<TeamScope>
  log: (row: TeamLogRow) => void
  /** 店铺、商品、达人、投放在店主电脑上：返回结果；本机自己做的返回 null */
  remote?: (channel: string, args: unknown[]) => Promise<unknown> | null
  now?: () => number
}): Promise<unknown> {
  const { access, channel, args, run } = input
  if (isAlwaysIpc(channel) || isCloudChecked(channel)) return run(args)
  const rule = ipcRule(channel, args)
  const note = (result: TeamLogResult, reason?: string) => {
    if (rule?.log) input.log({ channel, result, ...(reason ? { reason } : {}), shop: shopOf(args), at: (input.now ?? Date.now)() })
  }
  const deny = (reason: string) => {
    note('denied', reason)
    return new Error(reason)
  }
  const check = checkIpc(access, channel, args)
  if (!check.ok) throw deny(check.reason)
  const remote = input.remote?.(channel, args)
  if (remote) {
    try {
      return await remote
    } catch (error) {
      // 过滤和操作记录都在云端和店主电脑上做了，只有没连上云端的才在本机记
      if (!reachedCloud(error)) note('failed', text(error))
      throw error
    }
  }
  // 不限店铺、能看利润的也要走：有的方法对所有成员都要去掉一些字段
  const call = relayKeyOfChannel(channel)
  let result: unknown
  try {
    if (!call) result = await run(args)
    else {
      const actor: TeamRelayActor = { memberId: access.memberId, name: access.name, shops: access.shops, switches: access.switches, features: access.features }
      result = await (await input.scope()).runScoped(actor, call.ns, call.method, args, (...next) => run(next))
    }
  } catch (error) {
    note('failed', text(error))
    throw error
  }
  const failed = result && typeof result === 'object' && (result as { ok?: unknown }).ok === false
  note(failed ? 'failed' : 'ok', failed ? text((result as { error?: unknown; message?: unknown }).error ?? (result as { message?: unknown }).message ?? '没有成功') : undefined)
  return result
}

/* ------------------------------------------------------------------ 推给窗口的消息 */

type Payload = Record<string, any>
/** 哪个功能能收；没登记的不推给成员 */
const EVENTS: Record<string, { features: Array<keyof TeamAccess['features']>; wholeShopOnly?: true; trim?: (access: TeamAccess, payload: Payload) => Payload | null }> = {
  'clone:runtimeLog': { features: ['create'] },
  'media:segmentSplitProgress': { features: ['create'] },
  'liveSlicer:progress': { features: ['create'] },
  'mixPool:progress': { features: ['create'] },
  'tasks:event': { features: ['create'] },
  'videoWatermark:changed': { features: ['create'] },
  'plugin:tiktokCreative:changed': { features: ['create'] },
  // 对话里什么店都有
  'agentOs:event': { features: ['create'], wholeShopOnly: true },
  // 待审数量是全店的：能批准、看全部店铺的才带
  'contentHub:changed': {
    features: ['research', 'create', 'publish', 'products', 'ads', 'creators', 'business'],
    trim: (access, payload) => (access.shops || !access.switches.includes('approve') ? { kind: payload?.kind } : payload),
  },
  'hiddenPages:queue': { features: ['products', 'creators', 'business', 'ads'], wholeShopOnly: true },
  'plugin:tiktokGmvMax:syncProgress': { features: ['ads'], wholeShopOnly: true },
  'plugin:tiktokCreatorHub:inboxChanged': { features: ['creators'], trim: (access, payload) => (!access.shops || access.shops.some((shop) => shop.key === payload?.shopId) ? payload : null) },
  'plugin:tiktokCreatorHub:outreachChanged': {
    features: ['creators'],
    trim(access, payload) {
      if (!access.shops) return payload
      const shopIds = ((payload?.shopIds ?? []) as string[]).filter((id) => access.shops!.some((shop) => shop.key === id))
      return shopIds.length ? { shopIds, taskIds: [] } : null
    },
  },
}
const EVENT_ALWAYS = ['cloud:', 'updater:', 'moving:']

/** 返回要推的内容；null = 不推。access 为 null = 身份没确认或没人登录；店主不走这里 */
export function memberEvent(access: TeamAccess | null, channel: string, args: unknown[]): unknown[] | null {
  if (EVENT_ALWAYS.some((prefix) => channel.startsWith(prefix))) return args
  const rule = access ? EVENTS[channel] : undefined
  if (!access || !rule || !rule.features.some((feature) => access.features[feature] !== 'none')) return null
  const partial = Boolean(access.shops) || !access.switches.includes('seeProfit')
  if (rule.wholeShopOnly && partial) return null
  if (!rule.trim) return args
  const first = rule.trim(access, args[0] as Payload)
  return first ? [first, ...args.slice(1)] : null
}
