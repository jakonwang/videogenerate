/**
 * 桌面端云端授权：账号登录、设备激活、签名授权令牌的离线校验与定时刷新，以及购买 / 兑换。
 *
 * 构建模式（编译期常量，用户无法在运行时修改）：
 *   enforced：商业版，必须登录且会员有效才能使用业务功能
 *   off     ：内部版，不做授权限制（登录仍可用，只是不强制）
 */
import { app, BrowserWindow, dialog, ipcMain, shell, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { machineIdSync } from 'node-machine-id'
import { CloudClientError, createCloudClient } from '../../shared/cloud/client'
import { checkEntitlementToken, verifyEntitlementToken } from '../../shared/cloud/entitlementToken'
import { ENTITLEMENT_PUBLIC_KEY_PEM } from '../../shared/cloud/entitlementPublicKey'
import type { CloudDevice, CloudEntitlement, CloudFeature, CloudPayChannel, CloudUser, EntitlementTokenPayload } from '../../shared/cloud/types'
import { AI_PROXY_PATH, applyManagedSettings, SECRET_MASK_PREFIX, toProxiedManagedSettings, type LocalModelCredentials, type ManagedSoftwareSettings } from '../../shared/cloud/managedSettings'
import type { TeamAccess, TeamMe } from '../../shared/cloud/team'
import { decryptRuntimeString, encryptRuntimeString, isRuntimeEncryptionAvailable } from './runtimeCrypto'
import { assertSameSpender, setTeamGateSource, teamGateChanged, withTenant, type TeamGate } from './teamGate'
import { confirmTeam, mayUse, MEMBER_REFRESH_MS, resolveIdentity, SESSION_FORMAT, type BlockedReason, type Identity, type SavedTeam, type TeamLock } from './teamIdentity'
import { isAlwaysIpc, runMemberIpc } from './teamIpc'
import { createTeamLog } from './teamLog'
import { withMember } from './teamMember'
import { createTeamRemote } from './teamRemote'
import { setOwnerPublisher } from '../modules/tiktok-publisher/ownerPublisher'
import { getAppPaths } from './paths'
import { firstVisit, lastTenant } from '../modules/cloud-sync/tenantState'
import { setQiniuUploadGrantProvider } from '../modules/clone/qiniu'
import { setProductCutoutProvider } from '../modules/live-photo/pasteReplace'
import { setJustoneProvider } from '../modules/justone/client'
import { setTikhubBaseUrlOverride } from '../modules/video-parser-download/tikhub'
import { setLivePhotoAutoFlowConcurrency } from '../modules/live-photo/autoFlowQueue'

declare const __VG_LICENSE_MODE__: string | undefined
declare const __VG_CLOUD_API_BASE__: string | undefined

export type LicenseMode = 'enforced' | 'off'

export type CloudLicenseStatus = {
  mode: LicenseMode
  /** 是否可以使用业务功能（off 模式恒为 true） */
  licensed: boolean
  loggedIn: boolean
  /** 未授权原因 */
  reason: 'ok' | 'not_logged_in' | 'no_entitlement' | 'device_limit' | 'expired' | 'invalid_token' | 'clock_rollback' | 'account_disabled' | 'identity_unconfirmed' | 'offline_too_long'
  account: string | null
  displayName: string | null
  role: CloudUser['role'] | null
  unlimited: boolean
  planName: string | null
  planExpiresAt: number | null
  tokenExpiresAt: number | null
  features: CloudFeature[]
  /** 最近一次刷新是否因为网络失败而使用了离线令牌 */
  offline: boolean
  cloudApiBase: string
  machineId: string
  /** 软件设置（平台 Key、模型、存储）是否由后台统一下发 */
  managedSettings: boolean
  /** 后台「公告与开关」下发的内容 */
  announcement: string
  supportContact: string
  /** 当前版本低于后台设置的最低可用版本 */
  updateRequired: boolean
  minVersion: string
  /** 后台关闭的功能模块（商业版生效） */
  disabledFeatures: CloudFeature[]
  /** 登录的是成员：他现在的权限。店主、没登录为 null */
  team: TeamAccess | null
  /** 数据归谁：店主的 id */
  dataUserId: string | null
  /** 成员第一次登录、被重设密码后，要先改密码 */
  mustChangePassword: boolean
}

type PersistedState = {
  /** 服务器确认过身份才有；旧版本存的没有 */
  format?: number
  team?: SavedTeam
  sessionToken: string
  user: CloudUser | null
  entitlement: CloudEntitlement | null
  entitlementToken: string | null
  lastSeenAt: number
  reason?: CloudLicenseStatus['reason']
  /** 本机当前是否在使用后台下发的设置 */
  managedActive?: boolean
  managedVersion?: string
}

const REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000
const IPC_ALLOW_PREFIXES = ['app:', 'window:', 'cloud:', 'updater:', 'moving:']

export function getLicenseMode(): LicenseMode {
  const raw = typeof __VG_LICENSE_MODE__ !== 'undefined' ? __VG_LICENSE_MODE__ : 'off'
  return raw === 'enforced' ? 'enforced' : 'off'
}

export function getCloudApiBase(): string {
  const builtIn = (typeof __VG_CLOUD_API_BASE__ !== 'undefined' && __VG_CLOUD_API_BASE__) || 'http://127.0.0.1:18300'
  // 只有开发环境允许用环境变量改地址，避免打包后被指向伪造的授权服务器
  const override = !app.isPackaged ? process.env.VG_CLOUD_API_BASE?.trim() : ''
  return (override || builtIn).replace(/\/+$/, '')
}

function getPublicKeyPem(): string {
  const override = !app.isPackaged ? process.env.VG_ENTITLEMENT_PUBLIC_KEY_PEM?.trim() : ''
  return override || ENTITLEMENT_PUBLIC_KEY_PEM
}

let cachedMachineId = ''
export function getMachineId(): string {
  if (!cachedMachineId) {
    try {
      // 默认返回 sha256 后的机器码，不上传原始硬件标识
      cachedMachineId = machineIdSync().slice(0, 128)
    } catch {
      cachedMachineId = `fallback-${hostname()}`.slice(0, 128)
    }
  }
  return cachedMachineId
}

const statePath = () => join(app.getPath('userData'), 'cloud-session.dat')

let state: PersistedState | null = null
/** 登录状态文件是本机加密过的（或这台电脑没有加密可用）：明文的谁都能改，不能凭它当店主 */
let stateTrusted = true

/* ------------------------------------------------------------------ 现在是谁在用（判断在 teamIdentity.ts） */

const lockPath = () => join(app.getPath('userData'), 'cloud-team.json')
let lock: TeamLock | null = null
/** 成员被停用等：退出后登录页上说一声 */
let endedReason: 'account_disabled' | null = null
/** 换成第一次来的店主：说一声原来的商品不传给他。只在这次开着软件时显示 */
let switchNotice = ''
const SWITCH_NOTICE = '换了新的店主账号：这台电脑里原来的商品不会传到新账号'
/** 同步进度文件，里面记着这台电脑给哪个店主同步过 */
const syncStatePath = () => join(getAppPaths().dbDir, 'cloud-sync.json')
let offlineMark = performance.now()

function loadLock() {
  if (!existsSync(lockPath())) return
  try {
    const saved = JSON.parse(readFileSync(lockPath(), 'utf8')) as TeamLock
    lock = { userId: String(saved?.userId || ''), dataUserId: String(saved?.dataUserId || ''), since: Number(saved?.since) || Date.now() }
  } catch {
    // 有这个文件就说明成员用过，内容坏了也不能当没有
    lock = { userId: '', dataUserId: '', since: Date.now() }
  }
}
async function setLock(next: TeamLock | null) {
  if (JSON.stringify(next) === JSON.stringify(lock)) return
  lock = next
  if (next) await writeFile(lockPath(), JSON.stringify(next), 'utf8')
  else await rm(lockPath(), { force: true })
}

let tokenMemo: { raw: string; userId: string; payload: EntitlementTokenPayload | null } | null = null
function signedToken(): EntitlementTokenPayload | null {
  const raw = state?.entitlementToken
  const userId = state?.user?.id
  if (!raw || !userId) return null
  if (tokenMemo?.raw !== raw || tokenMemo.userId !== userId) {
    const payload = verifyEntitlementToken(raw, getPublicKeyPem())
    tokenMemo = { raw, userId, payload: payload && payload.mid === getMachineId() && payload.sub === userId ? payload : null }
  }
  return tokenMemo.payload
}
function currentIdentity(): Identity {
  const team = state?.team?.access ? { ...state.team, offlineMs: state.team.offlineMs + (performance.now() - offlineMark) } : state?.team
  return resolveIdentity({ session: state ? { format: state.format, user: state.user, team, lastSeenAt: state.lastSeenAt, tokenMissing: !state.entitlementToken } : null, trusted: stateTrusted, token: signedToken(), lock, now: Date.now() })
}
const needsNewPassword = (who: Identity) => who.kind === 'member' && Boolean(state?.user?.mustChangePassword)

const BLOCKED_TEXT: Record<BlockedReason, string> = {
  signed_out: '请先登录',
  identity_unconfirmed: '身份还没确认，联网一次就好',
  offline_too_long: '断网太久了，联网后才能继续用',
  other_shop: '这台电脑登录过别家店的成员账号，请原店主先登录一次',
}
const NEW_PASSWORD_TEXT = '第一次登录要先改密码'

setTeamGateSource((): TeamGate => {
  const who = currentIdentity()
  if (who.kind === 'blocked') return { kind: 'blocked', reason: BLOCKED_TEXT[who.reason] }
  if (who.kind !== 'member') return { kind: 'owner' }
  return needsNewPassword(who) ? { kind: 'blocked', reason: NEW_PASSWORD_TEXT } : { kind: 'member', access: who.team.access, since: who.team.since }
})

/** 云端说了登录的是谁：记下来。期间换人登录了就不记 */
async function applyMe(mine: PersistedState, me: { user: CloudUser; entitlement: CloudEntitlement; team?: TeamMe }) {
  // 锁坏了，但登录着的就是成员：归谁以他为准，顺手把锁补好
  const known = !lock || lock.dataUserId ? null : stateTrusted && mine.team?.access ? mine.team.dataUserId : await lastTenant(syncStatePath())
  if (state !== mine) return
  const now = Date.now()
  mine.user = me.user
  mine.entitlement = me.entitlement
  mine.team = confirmTeam({ userId: me.user.id, team: me.team, before: mine.team, lock, now })
  mine.format = SESSION_FORMAT
  stateTrusted = true
  if (mine.team.access && mine.team.confirmedAt === now) {
    offlineMark = performance.now()
    mine.lastSeenAt = now
  }
  // 先锁再存：中途断电也不会变回店主。不是原来那家店的，锁不动：成员停用这台，店主要原店主登录
  if (mayUse(lock, mine.team.dataUserId, known)) await setLock(mine.team.access ? { userId: me.user.id, dataUserId: mine.team.dataUserId, since: mine.team.since } : null)
  if (state === mine) await saveState()
}

const signedOut = (error: unknown) => error instanceof CloudClientError && (error.status === 401 || error.code === 'ACCOUNT_DISABLED')

let confirming: Promise<void> | null = null
let confirmTriedAt = -Infinity
/** 问一次云端现在是谁、什么权限。成员每 5 分钟问一次；被停用马上退出 */
function confirmIdentity(): Promise<void> {
  if (confirming) return confirming
  const mine = state
  if (!mine) return Promise.resolve()
  confirmTriedAt = performance.now()
  const now = (async () => {
    const before = JSON.stringify([mine.team?.access, mine.user?.mustChangePassword, currentIdentity().kind])
    try {
      await applyMe(mine, await clientFor(mine.sessionToken).me())
      if (state === mine) offline = false
      const who = currentIdentity()
      // 不是这台电脑原来那家店的：退回登录页，登录时会说清楚
      if (state === mine && who.kind === 'blocked' && who.reason === 'other_shop') {
        await clearManagedCredentials()
        if (state === mine) { state = null; await saveState() }
      }
    } catch (error) {
      if (state !== mine) return
      if (!signedOut(error)) {
        if (error instanceof CloudClientError && error.code === 'NETWORK') offline = true
        return
      }
      await endSession(error, mine)
    }
    if (state !== mine || JSON.stringify([mine.team?.access, mine.user?.mustChangePassword, currentIdentity().kind]) !== before) broadcast()
  })().finally(() => { confirming = null })
  return (confirming = now)
}
/** 身份没确认、断网太久：先等一次联网确认，免得店主升级后一打开就报错 */
async function settleIdentity() {
  const who = currentIdentity()
  if (who.kind !== 'blocked' || who.reason === 'signed_out' || !state) return
  if (!confirming && performance.now() - confirmTriedAt < 10_000) return
  await Promise.race([confirmIdentity(), new Promise<void>((resolve) => { setTimeout(resolve, 8_000).unref?.() })])
}
/** 云端不认这个登录了 */
async function endSession(error: unknown, mine: PersistedState) {
  await clearManagedCredentials()
  if (state !== mine) return
  endedReason = error instanceof CloudClientError && error.code === 'ACCOUNT_DISABLED' && lock ? 'account_disabled' : null
  state = null
  await saveState()
}

const TICK_MS = 60_000
let tickedKind: Identity['kind'] | null = null
let tickSavedAt = 0
/** 每分钟看一眼：成员断网多久了、权限该不该更新 */
function tick() {
  const mine = state
  const who = currentIdentity()
  if (mine && (who.kind === 'member' || who.kind === 'blocked')) {
    if (performance.now() - confirmTriedAt >= (who.kind === 'member' ? MEMBER_REFRESH_MS : TICK_MS) - 1_000) void confirmIdentity()
    if (who.kind === 'member' && mine.team) {
      mine.lastSeenAt = Math.max(mine.lastSeenAt, Date.now())
      if (performance.now() - tickSavedAt >= MEMBER_REFRESH_MS) {
        tickSavedAt = performance.now()
        mine.team.offlineMs += performance.now() - offlineMark
        offlineMark = performance.now()
        void saveState().catch(() => undefined)
      }
      void teamLog.flush(who.team.access.memberId)
    }
  }
  if (tickedKind && tickedKind !== who.kind) broadcast()
  tickedKind = who.kind
}

const teamLog = createTeamLog({
  file: () => join(app.getPath('userData'), 'team-log.json'),
  sender: (memberId) => {
    const mine = state
    if (!mine?.team?.access || mine.team.access.memberId !== memberId) return null
    return (rows) => clientFor(mine.sessionToken).team.report(rows)
  },
  retryable: (error) => !(error instanceof CloudClientError) || error.code === 'NETWORK' || error.status >= 500 || [401, 403, 404, 429].includes(error.status),
})
/** 退出、换人前把没传完的操作记录传一下，传不完也不等 */
async function flushTeamLog() {
  const memberId = state?.team?.access?.memberId
  if (memberId) await Promise.race([teamLog.flush(memberId), new Promise<void>((resolve) => { setTimeout(resolve, 3_000).unref?.() })])
}

type RemoteClientConfig = { announcement: string; supportContact: string; minVersion: string; disabledFeatures: CloudFeature[] }
let remoteConfig: RemoteClientConfig = { announcement: '', supportContact: '', minVersion: '', disabledFeatures: [] }

/** 简单比较 x.y.z 版本号：a < b 返回负数 */
export function compareVersions(a: string, b: string): number {
  const pa = String(a).split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = String(b).split('.').map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/** 拉取后台公开配置（公告、最低版本、功能开关）；失败时保留上一次的值 */
async function syncRemoteConfig() {
  try {
    const { values } = await client.getConfig()
    const flags = (values['client.featureFlags'] ?? {}) as Record<string, unknown>
    remoteConfig = {
      announcement: String(values['client.announcement'] ?? '').trim(),
      supportContact: String(values['support.contact'] ?? '').trim(),
      minVersion: String(values['client.minVersion'] ?? '').trim(),
      disabledFeatures: Object.entries(flags)
        .filter(([, on]) => on === false)
        .map(([key]) => key as CloudFeature),
    }
    setLivePhotoAutoFlowConcurrency(values['client.livePhotoConcurrency'])
  } catch {
    // 离线时沿用上一次的配置
  }
}
let offline = false
let refreshTimer: NodeJS.Timeout | null = null
let tickTimer: NodeJS.Timeout | null = null
let refreshInflight: Promise<CloudLicenseStatus> | null = null

const client = createCloudClient({
  getBaseUrl: getCloudApiBase,
  getToken: () => state?.sessionToken ?? null,
  timeoutMs: 20_000,
})
let fixed: { token: string; client: typeof client } | null = null
/** 只用这一次登录的客户端：做到一半换人登录，也不会拿后面那个人的身份去做 */
function clientFor(token: string) {
  if (fixed?.token !== token) fixed = { token, client: createCloudClient({ getBaseUrl: getCloudApiBase, getToken: () => token, timeoutMs: 20_000 }) }
  return fixed.client
}

const tenantNow = () => state?.team?.dataUserId ?? state?.user?.id ?? null
/** 花点数、传文件用的客户端：开始这件事的人已经换掉就停下；没换就固定用这次登录，等回复时换人也不串 */
export function cloudForSpend(): typeof client {
  assertSameSpender(tenantNow())
  return state?.sessionToken ? clientFor(state.sessionToken) : client
}
const SPEND_PATHS = [`${AI_PROXY_PATH}/`, '/api/v1/justone/call', '/api/v1/usage/hold', '/api/v1/client/product-cutout', '/api/v1/client/qiniu-upload-grant']
export const isSpendUrl = (url: string) => SPEND_PATHS.some((path) => url.startsWith(`${getCloudApiBase()}${path}`))

// 电商数据接口（JustOneAPI）：令牌在服务器，登录后经云端调用、记账、扣点
setJustoneProvider({
  available: () => Boolean(state?.sessionToken),
  call: async (input) => {
    try {
      return await cloudForSpend().justoneCall(input)
    } catch (error) {
      // 原文是“无法连接云端服务：fetch failed”，看不出连的是哪；开发版默认连本机 18300，没开云端服务就会这样
      if (error instanceof CloudClientError && error.code === 'NETWORK') {
        const base = getCloudApiBase()
        const dev = !app.isPackaged && /127\.0\.0\.1|localhost/.test(base)
        throw new Error(dev
          ? `开发版连的是本机云端（${base}），它没启动。用 VG_CLOUD_API_BASE=https://www.klipmill.com 启动开发版，或用安装版`
          : `连不上 KLIPMILL 云端（${base}），检查网络后重试`)
      }
      throw error
    }
  },
  prices: () => client.justonePrices(),
  usage: () => client.justoneUsage(),
})

async function loadState() {
  if (!existsSync(statePath())) return
  try {
    const raw = await readFile(statePath(), 'utf8')
    const isPlain = raw.startsWith('plain:')
    const json = isPlain ? raw.slice(6) : decryptRuntimeString(raw)
    if (!json) return
    const parsed = JSON.parse(json) as PersistedState
    if (parsed && typeof parsed.sessionToken === 'string') {
      state = parsed
      stateTrusted = !isPlain || !isRuntimeEncryptionAvailable()
    }
  } catch (error) {
    console.warn('[cloud-license] 读取登录状态失败，需要重新登录', (error as Error).message)
    state = null
  }
}

let saving: Promise<void> = Promise.resolve()
/** 一个一个写：同时写会抢同一个临时文件，把后登录的人覆盖掉 */
const saveState = (): Promise<void> => (saving = saving.catch(() => undefined).then(writeState))
async function writeState() {
  if (!state) {
    await rm(statePath(), { force: true })
    return
  }
  // 明文文件里读来、还没联网确认的，不能存成加密的：下次打开就分不清了
  if (!stateTrusted) return
  const json = JSON.stringify(state)
  const encrypted = encryptRuntimeString(json)
  // 临时文件每次一个名字：重开软件时旧的还没退干净，两边同时写也不会抢走对方的
  const tmp = `${statePath()}.${randomUUID()}.tmp`
  try {
    await writeFile(tmp, encrypted ?? `plain:${json}`, 'utf8')
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await rename(tmp, statePath())
      } catch (error) {
        // 杀毒软件正在扫，等一下再换
        if (attempt >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(String((error as NodeJS.ErrnoException).code))) throw error
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)))
      }
    }
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw error
  }
}

function verifyLocalToken(): { ok: true; payload: EntitlementTokenPayload } | { ok: false; reason: CloudLicenseStatus['reason'] } {
  if (!state?.entitlementToken) return { ok: false, reason: state?.reason ?? (state ? 'no_entitlement' : 'not_logged_in') }
  const check = checkEntitlementToken({
    token: state.entitlementToken,
    publicKeyPem: getPublicKeyPem(),
    machineId: getMachineId(),
    now: Date.now(),
    lastSeenAt: state.lastSeenAt,
  })
  if (check.ok) return check
  if (check.reason === 'machine_mismatch' || check.reason === 'invalid') return { ok: false, reason: 'invalid_token' }
  return { ok: false, reason: check.reason }
}

export function getCloudLicenseStatus(): CloudLicenseStatus {
  const mode = getLicenseMode()
  const who = currentIdentity()
  const check = verifyLocalToken()
  const payload = check.ok ? check.payload : null
  const mustChangePassword = needsNewPassword(who)
  if (check.ok && who.kind !== 'blocked' && state && Date.now() > state.lastSeenAt) state.lastSeenAt = Date.now()
  return {
    mode,
    // 要先改密码的成员进得来，但只有改密码能用（见 installIpcLicenseGuard）
    licensed: who.kind !== 'blocked' && (mode === 'off' || check.ok || mustChangePassword),
    loggedIn: Boolean(state),
    reason: who.kind === 'blocked' ? (who.reason === 'signed_out' ? endedReason ?? 'not_logged_in' : who.reason === 'other_shop' ? 'identity_unconfirmed' : who.reason) : check.ok || mustChangePassword ? 'ok' : check.reason,
    account: state?.user?.account ?? null,
    displayName: state?.user?.displayName ?? null,
    role: state?.user?.role ?? null,
    unlimited: Boolean(payload?.unl),
    planName: state?.entitlement?.planName ?? null,
    planExpiresAt: payload ? (payload.lexp || null) : (state?.entitlement?.expiresAt ?? null),
    tokenExpiresAt: payload?.exp ?? null,
    features: payload?.feat ?? (mode === 'off' ? ['*'] : []),
    offline,
    cloudApiBase: getCloudApiBase(),
    machineId: getMachineId(),
    managedSettings: Boolean(state?.managedActive),
    announcement: [switchNotice, remoteConfig.announcement].filter(Boolean).join('；'),
    supportContact: remoteConfig.supportContact,
    minVersion: remoteConfig.minVersion,
    updateRequired: Boolean(remoteConfig.minVersion) && compareVersions(app.getVersion(), remoteConfig.minVersion) < 0,
    disabledFeatures: mode === 'enforced' ? remoteConfig.disabledFeatures : [],
    team: state?.team?.access ?? null,
    dataUserId: state?.team?.dataUserId ?? state?.user?.id ?? null,
    mustChangePassword,
  }
}

export function isFeatureAllowed(feature: CloudFeature): boolean {
  const status = getCloudLicenseStatus()
  if (status.mode === 'off') return true
  if (status.disabledFeatures.includes(feature)) return false
  return status.licensed && (status.features.includes('*') || status.features.includes(feature))
}

function broadcast() {
  teamGateChanged()
  const status = getCloudLicenseStatus()
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('cloud:statusChanged', status)
  }
}

function deviceInfo() {
  return {
    machineId: getMachineId(),
    deviceName: hostname().slice(0, 80),
    platform: `${process.platform}-${process.arch}`,
    appVersion: app.getVersion(),
    teamGuard: 1 as const,
  }
}

/* ------------------------------------------------------------------ 后台下发的软件设置 */

type ManagedCredentialsBridge = {
  load: () => Promise<Record<string, unknown>>
  save: (payload: Record<string, unknown>) => Promise<unknown>
}

let managedBridge: ManagedCredentialsBridge | null = null
let managedCache: ManagedSoftwareSettings | null = null
let managedSyncPending = false

/** 由 index.ts 在注册凭据 IPC 时提供读写本地凭据的方法 */
export function registerManagedCredentialsBridge(bridge: ManagedCredentialsBridge) {
  managedBridge = bridge
  if (managedSyncPending) void syncManagedSettings()
}

const HUB_FIELDS = ['ai666Hub', 'xibapiHub', 'gaoruiHub', 'apifoxHub'] as const
const FLAT_SECRET_FIELDS = ['grsaiApiKey', 'tikhubApiKey', 'qiniuAccessKey', 'qiniuSecretKey'] as const

/** 托管模式下给渲染进程的凭据：后台下发的密钥只给掩码 */
export function maskManagedCredentialsForRenderer<T>(creds: T): T {
  // 成员在内部版上也只能看到掩码
  if ((!state?.managedActive && !state?.team?.access) || !creds || typeof creds !== 'object') return creds
  const copy = JSON.parse(JSON.stringify(creds)) as Record<string, any>
  const mask = (v: unknown) => (v ? `${SECRET_MASK_PREFIX}${String(v).slice(-4)}` : '')
  const secrets = state?.team?.access ? [...FLAT_SECRET_FIELDS, 'seedanceApiKey', 'openaiApiKey', 'replicateApiToken'] : FLAT_SECRET_FIELDS
  for (const field of secrets) if (field in copy) copy[field] = mask(copy[field])
  for (const field of HUB_FIELDS) if (copy[field] && typeof copy[field] === 'object') copy[field] = { ...copy[field], apiKey: mask(copy[field].apiKey) }
  return copy as T
}

/** 托管模式下保存设置：后台负责的字段始终用后台的值覆盖（掩码不会被写回） */
export function overlayManagedCredentials(payload: Record<string, unknown>): Record<string, unknown> {
  if (state?.team?.access) throw new Error('模型和密钥只有店主能改')
  if (!state?.managedActive) return payload
  if (!managedCache) throw new Error('当前设置由管理员统一配置，请联网同步后再修改')
  return applyManagedSettings(payload as LocalModelCredentials, managedCache)
}

/** 托管模式下，七牛上传凭证和 TikHub 请求都改走云端（AK/SK、TikHub Key 不在本机） */
function installManagedProxyHooks(active: boolean) {
  if (!active) {
    setQiniuUploadGrantProvider(null)
    setProductCutoutProvider(null)
    setTikhubBaseUrlOverride(null)
    return
  }
  // 图生视频「贴真实商品」的抠图：腾讯云密钥只在服务器，商品图发到云端抠
  setProductCutoutProvider(async (input) => {
    if (!state?.sessionToken) throw new Error('请先登录账号再使用贴真实商品')
    return await cloudForSpend().productCutout(input)
  })
  setQiniuUploadGrantProvider(async (input) => {
    if (!state?.sessionToken) throw new Error('请先登录账号再上传素材')
    return await cloudForSpend().qiniuUploadGrant({ machineId: getMachineId(), fileName: input.fileName, keyPrefix: input.keyPrefix })
  })
  setTikhubBaseUrlOverride(`${getCloudApiBase().replace(/\/+$/, '')}${AI_PROXY_PATH}/tikhub`)
}

/**
 * 拉取后台设置。平台 Key 不会下发：云端返回去密钥的设置 + 代理令牌，
 * 本机把各平台地址改成云端代理地址、Key 改成代理令牌，生成请求由云端转发并扣点。
 */
async function syncManagedSettings() {
  const mine = state
  if (!mine?.entitlementToken) return
  if (!managedBridge) {
    managedSyncPending = true
    return
  }
  managedSyncPending = false
  try {
    const result = await clientFor(mine.sessionToken).getManagedSettings(getMachineId())
    // 期间换人登录了：不能把前一个人的令牌写进来
    if (state !== mine) return
    if (result.settings && result.proxyToken) {
      const proxied = toProxiedManagedSettings(result.settings, { cloudBaseUrl: getCloudApiBase(), token: result.proxyToken })
      managedCache = proxied
      const current = (await managedBridge.load()) as LocalModelCredentials
      if (state !== mine) return
      await managedBridge.save(applyManagedSettings(current, proxied))
      if (state !== mine) return
      state.managedActive = true
      state.managedVersion = result.version
      installManagedProxyHooks(true)
      await saveState()
    } else if (state.managedActive) {
      await clearManagedCredentials()
    }
  } catch (error) {
    // 离线时沿用已应用的设置；其它错误只记日志，不影响授权
    if (!(error instanceof CloudClientError && error.code === 'NETWORK')) {
      console.warn('[cloud-license] 同步软件设置失败', (error as Error)?.message ?? error)
    }
  }
}

/** 退出登录 / 授权失效 / 后台关闭下发时，从本机删除代理令牌和代理地址 */
async function clearManagedCredentials() {
  const wasActive = Boolean(state?.managedActive)
  managedCache = null
  installManagedProxyHooks(false)
  if (state) {
    state.managedActive = false
    state.managedVersion = undefined
  }
  if (!wasActive || !managedBridge) return
  try {
    const current = (await managedBridge.load()) as Record<string, any>
    const proxyRoot = `${getCloudApiBase().replace(/\/+$/, '')}${AI_PROXY_PATH}`
    const isProxyUrl = (value: unknown) => String(value || '').startsWith(proxyRoot)
    for (const field of FLAT_SECRET_FIELDS) current[field] = ''
    if (isProxyUrl(current.grsaiHost)) current.grsaiHost = ''
    for (const field of HUB_FIELDS) {
      if (!current[field] || typeof current[field] !== 'object') continue
      current[field] = { ...current[field], apiKey: '', ...(isProxyUrl(current[field].baseUrl) ? { baseUrl: '' } : {}) }
    }
    await managedBridge.save(current)
  } catch (error) {
    console.warn('[cloud-license] 清除下发的设置失败', (error as Error)?.message ?? error)
  }
}

type ActivateResult = { ok: true } | { ok: false; reason: CloudLicenseStatus['reason']; message: string; devices?: CloudDevice[]; maxDevices?: number }

/** 用当前会话向云端激活本机并拿新令牌。网络失败时保留旧令牌（离线宽限） */
async function activate(): Promise<ActivateResult> {
  const mine = state
  if (!mine) return { ok: false, reason: 'not_logged_in', message: '请先登录' }
  // 改完密码才能激活
  if (needsNewPassword(currentIdentity())) return { ok: true }
  const replaced = { ok: false as const, reason: 'not_logged_in' as const, message: '已换了账号登录' }
  try {
    const result = await clientFor(mine.sessionToken).activateDevice(deviceInfo())
    if (state !== mine) return replaced
    offline = false
    state.entitlement = result.entitlement
    state.entitlementToken = result.entitlementToken
    state.reason = 'ok'
    state.lastSeenAt = Math.max(state.lastSeenAt, Date.now())
    await saveState()
    await syncManagedSettings()
    return { ok: true }
  } catch (error) {
    if (!(error instanceof CloudClientError)) throw error
    if (state !== mine) return replaced
    console.warn('[cloud-license] activate failed', error.status, error.code, error.message)
    if (error.code === 'NETWORK' || error.status >= 500) {
      offline = true
      return { ok: false, reason: verifyLocalToken().ok ? 'ok' : 'not_logged_in', message: error.message }
    }
    offline = false
    if (signedOut(error)) {
      await endSession(error, mine)
      return { ok: false, reason: error.code === 'ACCOUNT_DISABLED' ? 'account_disabled' : 'not_logged_in', message: error.message }
    }
    if (error.code === 'NO_ENTITLEMENT' || error.code === 'DEVICE_LIMIT') {
      const details = (error.details ?? {}) as { devices?: CloudDevice[]; maxDevices?: number; entitlement?: CloudEntitlement }
      await clearManagedCredentials()
      state.entitlementToken = null
      state.reason = error.code === 'NO_ENTITLEMENT' ? 'no_entitlement' : 'device_limit'
      if (details.entitlement) state.entitlement = details.entitlement
      await saveState()
      return { ok: false, reason: state.reason, message: error.message, devices: details.devices, maxDevices: details.maxDevices }
    }
    return { ok: false, reason: 'invalid_token', message: error.message }
  }
}

async function doRefresh(): Promise<CloudLicenseStatus> {
  await syncRemoteConfig()
  if (state) {
    await confirmIdentity()
    teamGateChanged()
    if (state) await activate()
  }
  return getCloudLicenseStatus()
}

export function refreshCloudLicense(): Promise<CloudLicenseStatus> {
  if (refreshInflight) return refreshInflight
  // 先保存 promise 再在 finally 里按引用清理：doRefresh 同步完成时也不会留下陈旧的 inflight
  const current = doRefresh().finally(() => {
    if (refreshInflight === current) refreshInflight = null
    broadcast()
  })
  refreshInflight = current
  return current
}

function errorPayload(error: unknown) {
  if (error instanceof CloudClientError) return { ok: false as const, error: error.message, code: error.code, details: error.details }
  return { ok: false as const, error: (error as Error)?.message ?? String(error), code: 'INTERNAL' }
}

/** 取店主电脑上的文件、传图可能很久，不用平时 20 秒的限制 */
function memberCloud() {
  const session = getCloudSyncSession()
  if (!session?.access || !state?.sessionToken) throw new Error('请先登录')
  const token = state.sessionToken
  return { relay: session.client.relay, files: createCloudClient({ getBaseUrl: getCloudApiBase, getToken: () => token, timeoutMs: 10 * 60_000 }).sync }
}
const windowOf = (event: unknown) => BrowserWindow.fromWebContents((event as Electron.IpcMainInvokeEvent).sender)
/** 成员的电脑上没有店铺数据：店铺、商品、达人、投放交给店主的电脑 */
export const teamRemote = createTeamRemote({
  memberId: () => getCloudSyncSession()?.access?.memberId ?? null,
  call: async (ns, method, args, target) => await memberCloud().relay.call(ns, method, args, target),
  upload: async (body, mime) => await memberCloud().files.uploadFile(body, mime),
  download: async (fileId) => new Uint8Array(await (await memberCloud().files.downloadFile(fileId)).arrayBuffer()),
  cacheDir: () => getAppPaths().cacheDir,
  async pickFile(event, filter) {
    const window = windowOf(event)
    const options: OpenDialogOptions = { properties: ['openFile'], filters: [filter] }
    const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    return picked.canceled ? null : picked.filePaths[0] || null
  },
  async pickFolder(event) {
    const window = windowOf(event)
    const options: OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] }
    const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    return picked.canceled ? null : picked.filePaths[0] || null
  },
  async savePath(event, name, filter) {
    const window = windowOf(event)
    const options: SaveDialogOptions = { defaultPath: name, filters: [filter] }
    const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
    return picked.canceled ? null : picked.filePath || null
  },
  openFolder: (path) => void shell.openPath(path),
  productToCloud: async (id) => (await import('../modules/cloud-sync/service')).cloudProductIdForLocal(id),
  productFromCloud: async (id) => (await import('../modules/cloud-sync/service')).localProductIdForCloud(id),
  hasProduct: async (id) => (await (await import('../modules/products/repo')).productsRepo.list()).some((item) => item.id === id),
  stateDir: () => getAppPaths().dbDir,
  describeDraft: async (path, defaults) => await (await import('../modules/content-hub/storyLinks')).withStory(path, defaults),
  async creativeShot({ taskId, shotId }) {
    const task = await (await import('../modules/tiktok-creative-studio/repo')).tiktokCreativeStudioRepo.get(taskId)
    const shot = task?.shots.find((item) => item.shotId === shotId)
    const path = shot?.subtitleVideoPath || shot?.resultVideoPath
    if (!task || !shot || shot.status !== 'completed' || !path || !existsSync(path)) throw new Error('这条视频还没做好，或文件已经不在了')
    return { path, posterPath: shot.posterPath, productId: task.productId || undefined }
  },
})
setOwnerPublisher(teamRemote.publisher)

/**
 * 给所有 ipcMain.handle 套上检查，必须在注册任何业务 IPC 之前调用。
 * - 商业版：没授权时只放行登录、窗口控制等白名单通道
 * - 两种版本都装：成员按规则表检查；身份没确认的只能登录。店主照旧
 */
export function installIpcLicenseGuard() {
  const enforced = getLicenseMode() === 'enforced'
  const originalHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = ((channel: string, listener: Parameters<typeof ipcMain.handle>[1]) => {
    const assertLicensed = () => {
      if (enforced && !IPC_ALLOW_PREFIXES.some((prefix) => channel.startsWith(prefix)) && !getCloudLicenseStatus().licensed) {
        throw new Error('LICENSE_REQUIRED: 请先登录并开通会员')
      }
    }
    return originalHandle(channel, (event, ...args) => {
      const run = (memberId: string | null, next: unknown[]) => withTenant(channel.startsWith('cloud:') ? null : tenantNow(), () => withMember(memberId, () => listener(event, ...next)))
      const isOwner = (who: Identity) => who.kind === 'owner' || who.kind === 'none'
      if (isOwner(currentIdentity())) {
        assertLicensed()
        return run(null, args)
      }
      return (async () => {
        if (isAlwaysIpc(channel)) return await run(null, args)
        await settleIdentity()
        const who = currentIdentity()
        if (isOwner(who)) {
          assertLicensed()
          return await run(null, args)
        }
        if (who.kind !== 'member') {
          if (channel.startsWith('updater:')) return await run(null, args)
          throw new Error(`LICENSE_REQUIRED: ${BLOCKED_TEXT[(who as Extract<Identity, { kind: 'blocked' }>).reason]}`)
        }
        if (needsNewPassword(who)) throw new Error(NEW_PASSWORD_TEXT)
        assertLicensed()
        const { access } = who.team
        return await runMemberIpc({
          access,
          channel,
          args,
          run: async (next) => run(access.memberId, await teamRemote.localArgs(channel, next)),
          remote: (name, input) => teamRemote.handle(event, name, input),
          scope: () => import('../modules/cloud-sync/teamScope'),
          log: (row) => void teamLog.add(access.memberId, row),
        })
      })()
    })
  }) as typeof ipcMain.handle
}

/** 本地 Web API 服务（127.0.0.1）是否放行。它不经过上面的检查，成员不能用 */
export function isLocalApiAllowed(): boolean {
  const { kind } = currentIdentity()
  return (kind === 'owner' || kind === 'none') && getCloudLicenseStatus().licensed
}

export type CloudSyncSession = {
  client: typeof client
  /** 数据归谁：成员用店主的 id */
  userId: string
  canWrite: boolean
  access: TeamAccess | null
  /** 成员从什么时候开始用这台电脑；店主为 0 */
  since: number
}
/** 多端同步使用的云端会话：已登录才返回（离线令牌期间也返回，请求失败由调用方处理）。只认这一次登录，换人后不会变 */
export function getCloudSyncSession(): CloudSyncSession | null {
  if (!state?.sessionToken || !state.user) return null
  const who = currentIdentity()
  if (who.kind === 'blocked' || needsNewPassword(who)) return null
  const team = who.kind === 'member' ? who.team : null
  return { client: clientFor(state.sessionToken), userId: team?.dataUserId ?? state.user.id, canWrite: Boolean(state.entitlement?.active), access: team?.access ?? null, since: team?.since ?? 0 }
}

/** 登录：先问清楚是谁再换过来，问不到就算没登录成 */
async function signIn(account: string, password: string) {
  const result = await client.login({ account, password, client: 'desktop', ...deviceInfo() })
  const theirs = clientFor(result.sessionToken)
  const me = await theirs.me()
  const dataUserId = me.team?.dataUserId || me.user.id
  if (!mayUse(lock, dataUserId, lock && !lock.dataUserId ? await lastTenant(syncStatePath()) : null)) {
    await theirs.logout().catch(() => undefined)
    throw new CloudClientError(BLOCKED_TEXT.other_shop, 403, 'FORBIDDEN')
  }
  const notice = !me.team?.access && (await firstVisit(syncStatePath(), dataUserId)) ? SWITCH_NOTICE : ''
  await flushTeamLog()
  await clearManagedCredentials()
  const mine: PersistedState = { sessionToken: result.sessionToken, user: result.user, entitlement: result.entitlement, entitlementToken: null, lastSeenAt: Date.now() }
  state = mine
  offline = false
  endedReason = null
  switchNotice = notice
  await applyMe(mine, me)
  const activation = await activate()
  broadcast()
  void import('../modules/cloud-sync/service').then((sync) => sync.kickCloudSync()).catch(() => undefined)
  return { ok: true as const, status: getCloudLicenseStatus(), activation }
}

export async function initCloudLicense() {
  loadLock()
  await loadState()
  // 商业版托管模式：生成请求走云端代理，由云端扣点（本机不再持有平台密钥，也不在本机计费）。
  // 上次退出时仍是托管状态：先装上七牛 / TikHub 的云端钩子，同步完成前也能用。
  installManagedProxyHooks(Boolean(state?.managedActive))
  if (refreshTimer) clearInterval(refreshTimer)
  refreshTimer = setInterval(() => void refreshCloudLicense(), REFRESH_INTERVAL_MS)
  refreshTimer.unref?.()
  if (tickTimer) clearInterval(tickTimer)
  tickTimer = setInterval(tick, TICK_MS)
  tickTimer.unref?.()
  teamGateChanged()
  // 启动时后台刷新，不阻塞窗口显示；离线时继续用本地令牌
  void refreshCloudLicense().catch((error) => console.warn('[cloud-license] 刷新登录状态失败', (error as Error)?.message))
}

export function registerCloudLicenseIpc() {
  ipcMain.handle('cloud:getStatus', async () => {
    await settleIdentity()
    return getCloudLicenseStatus()
  })
  ipcMain.handle('cloud:refresh', async () => refreshCloudLicense())

  ipcMain.handle('cloud:login', async (_e, input: { account: string; password: string }) => {
    try {
      return await signIn(input.account, input.password)
    } catch (error) {
      return errorPayload(error)
    }
  })

  ipcMain.handle('cloud:register', async (_e, input: { account: string; password: string; displayName?: string }) => {
    try {
      await client.register(input)
      // 注册拿到的是 web 会话，桌面端再以 desktop 身份登录一次
      return await signIn(input.account, input.password)
    } catch (error) {
      return errorPayload(error)
    }
  })

  ipcMain.handle('cloud:changePassword', async (_e, oldPassword: string, newPassword: string) => {
    try {
      await client.changePassword(String(oldPassword ?? ''), String(newPassword ?? ''))
      return { ok: true as const, status: await refreshCloudLicense() }
    } catch (error) {
      return errorPayload(error)
    }
  })

  // 成员与权限：能不能做由云端按登录的人判断
  const team = <A extends unknown[], T extends object>(name: string, call: (...args: A) => Promise<T>) =>
    ipcMain.handle(`cloud:team:${name}`, async (_e, ...args) => {
      try {
        return { ...(await call(...(args as A))), ok: true as const }
      } catch (error) {
        return errorPayload(error)
      }
    })
  team('overview', client.team.overview)
  team('addMember', client.team.addMember)
  team('patchMember', client.team.patchMember)
  team('addRole', client.team.addRole)
  team('saveRole', client.team.saveRole)
  team('removeRole', client.team.removeRole)
  team('logs', client.team.logs)
  team('requests', client.team.requests)
  team('submitRequest', client.team.submitRequest)
  team('decideRequest', client.team.decideRequest)

  ipcMain.handle('cloud:logout', async () => {
    await flushTeamLog()
    endedReason = null
    try {
      if (state) await client.logout()
    } catch {
      // 离线或会话已失效时直接清本地
    }
    await clearManagedCredentials()
    state = null
    offline = false
    switchNotice = ''
    await saveState()
    broadcast()
    return { ok: true as const, status: getCloudLicenseStatus() }
  })

  ipcMain.handle('cloud:me', async () => {
    try {
      const me = await client.me()
      return { ok: true as const, ...me }
    } catch (error) {
      return errorPayload(error)
    }
  })

  ipcMain.handle('cloud:unbindDevice', async (_e, deviceId: string) => {
    try {
      const result = await client.unbindDevice(String(deviceId))
      const activation = await activate()
      broadcast()
      return { ok: true as const, devices: result.devices, activation, status: getCloudLicenseStatus() }
    } catch (error) {
      return errorPayload(error)
    }
  })

  ipcMain.handle('cloud:listPlans', async () => {
    try {
      return { ok: true as const, ...(await client.listPlans()) }
    } catch (error) {
      return errorPayload(error)
    }
  })

  ipcMain.handle('cloud:createOrder', async (_e, input: { planCode: string; channel: CloudPayChannel }) => {
    try {
      return { ok: true as const, ...(await client.createOrder({ planCode: String(input.planCode), channel: input.channel })) }
    } catch (error) {
      return errorPayload(error)
    }
  })

  ipcMain.handle('cloud:getOrder', async (_e, orderNo: string) => {
    try {
      const result = await client.getOrder(String(orderNo))
      if (result.order.status === 'paid') await refreshCloudLicense()
      return { ok: true as const, ...result, status: getCloudLicenseStatus() }
    } catch (error) {
      return errorPayload(error)
    }
  })

  ipcMain.handle('cloud:mockPay', async (_e, orderNo: string) => {
    try {
      const result = await client.mockPay(String(orderNo))
      await refreshCloudLicense()
      return { ok: true as const, ...result, status: getCloudLicenseStatus() }
    } catch (error) {
      return errorPayload(error)
    }
  })

  ipcMain.handle('cloud:listOrders', async () => {
    try {
      return { ok: true as const, ...(await client.listOrders(1)) }
    } catch (error) {
      return errorPayload(error)
    }
  })

  ipcMain.handle('cloud:redeem', async (_e, code: string) => {
    try {
      const result = await client.redeem(String(code))
      const status = await refreshCloudLicense()
      return { ok: true as const, status, redeemed: result.redeemed, credits: result.credits }
    } catch (error) {
      return errorPayload(error)
    }
  })

  ipcMain.handle('cloud:credits', async (_e, page?: number) => {
    try {
      return { ok: true as const, ...(await client.credits(Math.max(1, Math.floor(Number(page) || 1)))) }
    } catch (error) {
      return errorPayload(error)
    }
  })

  ipcMain.handle('cloud:pricing', async () => {
    try {
      return { ok: true as const, ...(await client.pricing()) }
    } catch (error) {
      return errorPayload(error)
    }
  })

  ipcMain.handle('cloud:getConfig', async () => {
    try {
      return { ok: true as const, ...(await client.getConfig()) }
    } catch (error) {
      return errorPayload(error)
    }
  })
}
