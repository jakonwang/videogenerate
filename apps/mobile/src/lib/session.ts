import { Preferences } from '@capacitor/preferences'
import { reactive } from 'vue'
import { createCloudClient, CloudClientError } from '@shared/cloud/client'
import type { CloudEntitlement, CloudUser } from '@shared/cloud/types'
import type { TeamMe } from '@shared/cloud/team'
import { accessKey, teamAccess } from '@desktop-src/lib/teamAccess'
import { clearPageCache } from '@desktop-src/lib/pageCache'
import { checkSync } from '@shared/cloud/teamRules'
import { adoptUnsent, useLocalDb } from './localDb'
import { isWeb } from './platform'

/**
 * 登录状态与云端客户端。会话令牌、云端地址、本机设备 id 存在 Preferences（Android SharedPreferences）。
 */

const KEYS = { token: 'session.token', baseUrl: 'cloud.baseUrl', deviceId: 'device.id', user: 'session.user', team: 'session.team' }
// The web version is served from the same domain as the cloud API (/app/ next to /api/v1), so it
// defaults to its own origin; the Android build gets the address at build time or from the login page.
const BUILT_IN_BASE = (import.meta.env.VITE_CLOUD_API_BASE || (isWeb ? window.location.origin : '')).replace(/\/+$/, '')
export const APP_VERSION = '0.1.0'

export const session = reactive({
  ready: false,
  token: '' as string,
  baseUrl: BUILT_IN_BASE,
  deviceId: '',
  user: null as CloudUser | null,
  entitlement: null as CloudEntitlement | null,
  /** 登录的是成员时有 access（他现在的权限）；店主、旧云端为 null */
  team: null as TeamMe | null,
  /** 最近一次在线校验失败的原因（离线时仍可用本地数据） */
  offlineReason: '',
})

/** 云端说权限不对：可能是店主刚改过，重新读一次自己的权限；要先改密码的直接去改密码页 */
let lastCheck = 0
function onTeamError(error: unknown) {
  const reason = error instanceof CloudClientError ? (error.details as { reason?: string } | undefined)?.reason : ''
  if (reason === 'password_change_required' && session.user) session.user = { ...session.user, mustChangePassword: true }
  if ((reason === 'password_change_required' || reason === 'team_denied') && Date.now() - lastCheck > 10_000) {
    lastCheck = Date.now()
    void refreshAccount()
  }
}
/** 每个接口失败时都过一遍 onTeamError，返回和报错不变 */
function watched<T extends object>(target: T): T {
  return new Proxy(target, {
    get(object, key) {
      const value = Reflect.get(object, key)
      if (typeof value === 'function')
        return (...args: unknown[]) => {
          const result = value.apply(object, args)
          if (result instanceof Promise) result.catch(onTeamError)
          return result
        }
      return value && typeof value === 'object' ? watched(value) : value
    },
  })
}
export const cloud = watched(createCloudClient({
  getBaseUrl: () => session.baseUrl,
  getToken: () => session.token,
  onUnauthorized: () => {
    void signOut(false)
  },
}))

async function readPref(key: string) {
  return (await Preferences.get({ key })).value || ''
}

/** 成员第一次登录、被重设密码：要先改密码，别的接口都用不了 */
export const needsNewPassword = () => Boolean(session.token && session.team?.access && session.user?.mustChangePassword)

/** 权限的短编号：成员的本机数据按它分开放 */
async function memberDbKey(team: TeamMe | null) {
  const access = team?.access
  if (!access) return ''
  let hash = 5381
  for (const char of accessKey(access)) hash = ((hash * 33) ^ char.charCodeAt(0)) >>> 0
  return `${access.memberId}-${hash.toString(36)}`
}
async function applyTeam(team: TeamMe | null) {
  session.team = team
  teamAccess.value = team?.access ?? null
  await useLocalDb(await memberDbKey(team))
  const access = team?.access
  if (access) await adoptUnsent(access.memberId, (record) => checkSync(access, record.collection, 'write', record).ok).catch(() => undefined)
}
async function saveTeam(team: TeamMe | null) {
  if (team?.access) await Preferences.set({ key: KEYS.team, value: JSON.stringify(team) })
  else await Preferences.remove({ key: KEYS.team })
}

function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function deviceName() {
  if (isWeb) return '网页版'
  const ua = navigator.userAgent
  const match = /Android [\d.]+; ([^;)]+)/.exec(ua)
  return match ? match[1].replace(/ Build\/.*$/, '').trim() : 'Android'
}

export async function initSession() {
  const savedBase = await readPref(KEYS.baseUrl)
  // 安装包内置了正式地址时，忽略调试留下的本机地址：覆盖安装不会清掉它，手机上永远连不通
  const stale = BUILT_IN_BASE && /^https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:|\/|$)/i.test(savedBase)
  session.baseUrl = (!stale && savedBase) || BUILT_IN_BASE
  session.token = await readPref(KEYS.token)
  session.deviceId = await readPref(KEYS.deviceId)
  if (!session.deviceId) {
    session.deviceId = `mobile-${randomId()}`
    await Preferences.set({ key: KEYS.deviceId, value: session.deviceId })
  }
  const cachedUser = await readPref(KEYS.user)
  if (cachedUser) {
    try {
      session.user = JSON.parse(cachedUser)
    } catch {
      session.user = null
    }
  }
  try {
    await applyTeam(JSON.parse((await readPref(KEYS.team)) || 'null'))
  } catch {
    // 内容坏了分不清是谁：重新登录
    session.token = ''
  }
  session.ready = true
  if (session.token) void refreshAccount()
}

export async function setBaseUrl(value: string) {
  session.baseUrl = value.trim().replace(/\/+$/, '')
  await Preferences.set({ key: KEYS.baseUrl, value: session.baseUrl })
}

export async function signIn(account: string, password: string) {
  if (!session.baseUrl) throw new Error('请先设置服务器地址')
  // The web version signs in as a browser session: it takes no device slot, so it never
  // replaces the user's phone. Membership is still checked on every member API.
  const result = await cloud.login({
    account,
    password,
    client: isWeb ? 'web' : 'mobile',
    machineId: isWeb ? undefined : session.deviceId,
    deviceName: deviceName(),
    platform: isWeb ? 'web' : 'android',
    appVersion: APP_VERSION,
  })
  // 先问清楚是店主还是成员、有什么权限，再开始读数据
  const me = await createCloudClient({ getBaseUrl: () => session.baseUrl, getToken: () => result.sessionToken }).me()
  await applyTeam(me.team ?? null)
  await saveTeam(session.team)
  session.token = result.sessionToken
  session.user = me.user
  session.entitlement = me.entitlement
  await Preferences.set({ key: KEYS.token, value: result.sessionToken })
  await Preferences.set({ key: KEYS.user, value: JSON.stringify(me.user) })
  // Registers this phone as one of the account's devices (counts towards the plan's device limit).
  if (!needsNewPassword()) await activatePhone()
}

/** 手机登记成账号的一台设备（网页不占设备数）；成员改完初始密码后再登记 */
async function activatePhone() {
  if (isWeb) return
  await cloud.activateDevice({ machineId: session.deviceId, deviceName: deviceName(), platform: 'android', appVersion: APP_VERSION })
}

export async function finishFirstPassword() {
  await refreshAccount()
  if (!needsNewPassword()) await activatePhone()
}

/** 网页版注册（和电脑端同一套账号），注册后直接登录 */
export async function registerAccount(account: string, password: string, displayName?: string) {
  if (!session.baseUrl) throw new Error('请先设置服务器地址')
  await cloud.register({ account, password, displayName: displayName || undefined })
  await signIn(account, password)
}

export async function refreshAccount() {
  try {
    const token = session.token
    const me = await cloud.me()
    if (session.token !== token) return
    // 权限变了：换一个空的本机库、整页重来，正开着的页面里不留旧内容
    if (accessKey(me.team?.access ?? null) !== accessKey(session.team?.access ?? null)) {
      await saveTeam(me.team ?? null)
      await Preferences.set({ key: KEYS.user, value: JSON.stringify(me.user) })
      window.location.reload()
      return
    }
    if (me.team) {
      session.team = me.team
      teamAccess.value = me.team.access
      await saveTeam(me.team)
    }
    session.user = me.user
    session.entitlement = me.entitlement
    session.offlineReason = ''
    await Preferences.set({ key: KEYS.user, value: JSON.stringify(me.user) })
  } catch (error) {
    if (error instanceof CloudClientError && error.code === 'NETWORK') session.offlineReason = '网络不可用，正在使用本地数据'
    else if (!(error instanceof CloudClientError && error.status === 401)) session.offlineReason = (error as Error).message
  }
}

export async function signOut(callServer = true) {
  if (callServer && session.token) {
    try {
      await cloud.logout()
    } catch {
      /* 已离线也允许退出 */
    }
  }
  // 页面记着的上次内容一起清掉，别让下一个账号看到
  clearPageCache()
  session.token = ''
  session.user = null
  session.entitlement = null
  session.team = null
  teamAccess.value = null
  await Preferences.remove({ key: KEYS.token })
  await Preferences.remove({ key: KEYS.team })
  await Preferences.remove({ key: KEYS.user })
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
