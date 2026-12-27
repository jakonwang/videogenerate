import { createRelay, needsTeamDesktop, oldDesktopError, type RelayService } from './relay'
import { createPublishApi } from './publishApi'
import { engineFilesToCloudRefs, routesToCloneEngine, type CloneEngine } from './cloneEngine'
import http from 'node:http'
import { createReadStream } from 'node:fs'
import type { AdminDataService } from './adminData'
import { createWebApp } from './webApp'
import type { CloudConfig } from './config'
import { API_KEY_PREFIX, type CloudService } from './service'
import { forMember, type SyncService } from './sync'
import type { AiService } from './ai'
import type { GenerationService } from './generate'
import type { RelayCall } from '../../../src/shared/cloud/relay'
import { SYNC_COLLECTIONS, SYNC_MAX_FILE_BYTES } from '../../../src/shared/cloud/sync'
import { CloudError, badRequest } from './security'
import type { TeamRunner } from './team'
import { withTeamActor } from './teamContext'
import type { UserRow } from './repo'
import { TEAM_MEMBER_HEADER } from '../../../src/shared/cloud/billing'
import { TEAM_FEATURES, canSwitch, checkTeamRule, type TeamAccess, type TeamCheck, type TeamRule } from '../../../src/shared/cloud/team'
import { checkRelay, checkSync, needsScopedDesktop, relayRule, syncRule } from '../../../src/shared/cloud/teamRules'
import { TEAM_AI_RULE, type AiProxy } from './aiProxy'
import type { JustoneService } from './justone'
import type { SceneSwapService } from './sceneSwap/service'
import type { ProductCutoutService } from './productCutout'

const MAX_BODY_BYTES = 1024 * 1024

type Ctx = {
  req: http.IncomingMessage
  url: URL
  params: Record<string, string>
  ip: string
  token: string | null
  rawBody: string
  /** 原始请求体（仅 binary 路由） */
  bodyBuffer: Buffer
  body: Record<string, any>
  /** 不是 public / admin 的接口，进处理函数前已登录 */
  auth: ReturnType<CloudService['authenticate']> | null
}

type Handler = (ctx: Ctx) => Promise<unknown> | unknown

/** 处理器返回此类型时按原样输出（支付回调需要特定的响应格式） */
type RawResponse = { __raw: true; status: number; body: string | Buffer; contentType: string; headers?: Record<string, string> }
const raw = (status: number, body: string | Buffer, contentType = 'text/plain; charset=utf-8', headers?: Record<string, string>): RawResponse => ({ __raw: true, status, body, contentType, headers })

/** 处理器返回此类型时从磁盘流式输出文件，支持 Range（视频拖动播放不用整段读进内存） */
type FileResponse = { __file: true; path: string; size: number; mime: string; headers?: Record<string, string> }
const fileResponse = (file: { path: string; size: number; mime: string }, headers?: Record<string, string>): FileResponse => ({ __file: true, ...file, headers })

function sendFile(req: http.IncomingMessage, res: http.ServerResponse, file: FileResponse) {
  res.setHeader('Content-Type', file.mime)
  res.setHeader('Accept-Ranges', 'bytes')
  for (const [name, value] of Object.entries(file.headers || {})) res.setHeader(name, value)
  let start = 0
  let end = file.size - 1
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim())
  if (range && file.size > 0) {
    if (range[1] === '' && range[2] !== '') {
      start = Math.max(0, file.size - Number(range[2]))
    } else {
      start = Number(range[1] || 0)
      if (range[2] !== '') end = Math.min(end, Number(range[2]))
    }
    if (start > end || start >= file.size) {
      res.statusCode = 416
      res.setHeader('Content-Range', `bytes */${file.size}`)
      res.end()
      return
    }
    res.statusCode = 206
    res.setHeader('Content-Range', `bytes ${start}-${end}/${file.size}`)
  } else {
    res.statusCode = 200
  }
  res.setHeader('Content-Length', String(file.size ? end - start + 1 : 0))
  if (req.method === 'HEAD' || !file.size) {
    res.end()
    return
  }
  const stream = createReadStream(file.path, { start, end })
  stream.on('error', () => res.destroy())
  res.on('close', () => stream.destroy())
  stream.pipe(res)
}

/** apiKey：服务器对接的 API Key（kmk_…）也能调这个接口；没标的一律拒绝 */
type RouteOptions = { maxBodyBytes?: number; apiKey?: boolean }

/**
 * 成员能不能调这个接口（每条路由必填；没登记的成员一律 403）：
 * - public：不用登录；admin：总后台（自己检查身份）
 * - account：看自己、改密码、退出，首次改密码前也能用
 * - self：任何成员都能用，只涉及自己或不含店铺内容；owner：只有店主
 * - handler：处理函数里按方法 / 集合 / 成员管理权限再查
 * - TeamRule：按功能和开关
 */
export type RouteTeam = 'public' | 'admin' | 'account' | 'self' | 'owner' | 'handler' | TeamRule
const SEE_CREATE: TeamRule = { features: ['create', 'research', 'products'] }
const EDIT_CREATE: TeamRule = { features: ['create'], level: 'edit' }
/** 图片、视频按内容编号取，编号只会出现在成员本来能看的记录里；表格里常有成本和客户，另外要「导出和删除」 */
const SEE_FILES: TeamRule = { features: [...TEAM_FEATURES] }
const UPLOAD: TeamRule = { features: [...TEAM_FEATURES], level: 'edit' }
const teamDenied = (check: Extract<TeamCheck, { ok: false }>, requestable = false) =>
  new CloudError('FORBIDDEN', check.reason, 403, { reason: 'team_denied', missing: check.missing, feature: check.feature, ...(requestable ? { requestable: true } : {}) })

const isSheet = (mime: string) => /spreadsheetml|ms-excel|csv/i.test(mime)

function checkRoute(access: TeamAccess, team: RouteTeam | undefined): TeamCheck {
  if (team === 'account' || team === 'self' || team === 'handler') return { ok: true }
  if (team === 'owner') return checkTeamRule(access, { owner: true })
  return checkTeamRule(access, !team || typeof team === 'string' ? null : team)
}

/* ---------------------------------------------------------------- 成员写同步记录 */

const REVIEW_RULE: TeamRule = { features: ['create'], switches: ['approve'], log: '审核成片' }
const REVIEW_KEYS = ['review', 'decision', 'decidedAt'] as const
const fileIdsIn = (value: unknown) => new Set(JSON.stringify(value ?? null).match(/\b[a-f0-9]{64}\b/g) ?? [])
/** 这几种一条就是一份素材 / 成片，少一个文件都算删；复刻、批次这类重做时会先清掉旧结果，全没了才算 */
const SINGLE_WORKS = new Set<string>([SYNC_COLLECTIONS.assets, SYNC_COLLECTIONS.models, SYNC_COLLECTIONS.generations, SYNC_COLLECTIONS.imageMaterials])

/** 没说删除、其实等于删除：写空、去掉文件、移进回收站。只对「删了 = 删素材或成片」的集合有意义 */
function losesWork(collection: string, saved: unknown, data: unknown) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length) return true
  const before = (saved && typeof saved === 'object' ? saved : {}) as { trashedAt?: unknown }
  const trashedAt = (data as { trashedAt?: unknown }).trashedAt
  if (trashedAt && trashedAt !== before.trashedAt) return true
  const files = [...fileIdsIn(saved)]
  if (!files.length) return false
  const left = fileIdsIn(data)
  return SINGLE_WORKS.has(collection) ? files.some((id) => !left.has(id)) : !files.some((id) => left.has(id))
}

/** 通过 / 不通过要有「批准」：没有的保留原来的审核结果，别的内容照常存 */
function guardReview(access: TeamAccess, saved: unknown, change: Record<string, unknown>) {
  const before = (saved && typeof saved === 'object' ? saved : { review: 'pending' }) as Record<string, unknown>
  const data = change.data as Record<string, unknown>
  if (REVIEW_KEYS.every((key) => (data[key] ?? null) === (before[key] ?? null))) return { change, kept: false, decided: false }
  if (canSwitch(access, 'approve')) return { change, kept: false, decided: true }
  const next = { ...data }
  for (const key of REVIEW_KEYS) {
    if (before[key] === undefined) delete next[key]
    else next[key] = before[key]
  }
  return { change: { ...change, data: next }, kept: true, decided: false }
}

function readBody(req: http.IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(badRequest('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/** 原始请求体按 JSON 解析；格式坏了是请求的错（400），不是服务器出错 */
function parseJsonBody(buffer: Buffer): any {
  try {
    return JSON.parse(buffer.toString('utf8') || '{}')
  } catch {
    throw badRequest('JSON 格式错误')
  }
}

function clientIp(req: http.IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    if (forwarded) return forwarded.slice(0, 64)
  }
  return String(req.socket.remoteAddress || '').slice(0, 64)
}

export function createCloudHttpHandler(config: CloudConfig, service: CloudService, sync: SyncService, ai: AiService, generation: GenerationService, relay: RelayService = createRelay(), cloneEngine?: CloneEngine, aiProxy?: AiProxy, sceneSwap?: SceneSwapService, adminData?: AdminDataService, productCutout?: ProductCutoutService, justone?: JustoneService) {
  const routes: Array<{ method: string; path: string; team: RouteTeam; pattern: RegExp; keys: string[]; handler: Handler; options: RouteOptions }> = []

  function route(method: string, path: string, team: RouteTeam, handler: Handler, options: RouteOptions = {}) {
    const keys: string[] = []
    const pattern = new RegExp(
      `^${path.replace(/:([a-zA-Z]+)/g, (_m, key: string) => {
        keys.push(key)
        return '([^/]+)'
      })}$`,
    )
    routes.push({ method, path, team, pattern, keys, handler, options })
  }

  const authOf = (ctx: Ctx) => (ctx.auth ??= service.authenticate(ctx.token))
  /** 业务数据归谁：店主自己，或成员的店主。读写数据、扣点都用它 */
  const user = (ctx: Ctx): UserRow => authOf(ctx).owner
  /** 登录的人自己：账号、密码、设备 */
  const self = (ctx: Ctx): UserRow => authOf(ctx).user
  /** 成员的权限；店主为 null */
  const accessOf = (ctx: Ctx) => authOf(ctx).access
  const admin = (ctx: Ctx) => {
    const current = service.authenticate(ctx.token, { admin: true }).user
    if (current.mustChangePassword) throw new CloudError('FORBIDDEN', '请先修改初始密码再使用管理后台', 403, { reason: 'password_change_required' })
    return { user: current, ip: ctx.ip }
  }
  const query = (ctx: Ctx) => Object.fromEntries(ctx.url.searchParams.entries())

  /* ---------------------------------------------------------------- 公共 */
  route('GET', '/api/v1/health', 'public', () => ({ status: 'up', time: Date.now() }))
  route('GET', '/api/v1/client/config', 'public', () => service.publicConfig())
  route('GET', '/api/v1/plans', 'public', () => service.listPlans())
  route('GET', '/api/v1/client/managed-settings', 'self', (ctx) => {
    const auth = authOf(ctx)
    return service.clientManagedSettings(auth.user, String(ctx.url.searchParams.get('machineId') || ''), auth.tokenHash)
  })
  route('POST', '/api/v1/client/qiniu-upload-grant', UPLOAD, (ctx) => service.qiniuUploadGrant(self(ctx), String(ctx.body.machineId || ''), ctx.body))
  // 图生视频「贴真实商品」：腾讯云抠图（密钥只在服务器），返回透明通道蒙版
  route(
    'POST',
    '/api/v1/client/product-cutout',
    TEAM_AI_RULE,
    async (ctx) => {
      if (!productCutout) throw new CloudError('BAD_REQUEST', '服务器没有开启抠图', 400)
      // 放宽了大小限制的路由不会自动解析 JSON，要自己解析
      return await productCutout.run(user(ctx).id, parseJsonBody(ctx.bodyBuffer))
    },
    { maxBodyBytes: 12 * 1024 * 1024 },
  )

  /* ---------------------------------------------------------------- 账号 */
  route('POST', '/api/v1/auth/register', 'public', (ctx) => service.register(ctx.body as any, ctx.ip))
  route('POST', '/api/v1/auth/login', 'public', (ctx) => service.login(ctx.body as any, ctx.ip))
  route('POST', '/api/v1/auth/logout', 'account', (ctx) => {
    const { tokenHash } = authOf(ctx)
    service.logout(tokenHash)
    return {}
  })
  route('GET', '/api/v1/me', 'account', (ctx) => service.me(self(ctx)), { apiKey: true })
  // 服务器对接用的 API Key：只能用登录会话管理，不能用 Key 管 Key
  route('GET', '/api/v1/me/api-keys', 'owner', (ctx) => service.listApiKeys(user(ctx)))
  route('POST', '/api/v1/me/api-keys', 'owner', (ctx) => service.createApiKey(user(ctx), ctx.body, ctx.ip))
  route('DELETE', '/api/v1/me/api-keys/:id', 'owner', (ctx) => service.revokeApiKey(user(ctx), ctx.params.id, ctx.ip))
  route('POST', '/api/v1/me/password', 'account', async (ctx) => {
    const auth = authOf(ctx)
    await service.changePassword(auth.user, ctx.body.oldPassword, ctx.body.newPassword, auth.tokenHash)
    return {}
  })

  /* ---------------------------------------------------------------- 设备 */
  route('POST', '/api/v1/devices/activate', 'self', (ctx) => service.activateDevice(self(ctx), ctx.body as any))
  route('DELETE', '/api/v1/devices/:id', 'self', (ctx) => {
    const current = self(ctx)
    service.unbindOwnDevice(current, ctx.params.id, ctx.ip)
    return { devices: service.me(current).devices }
  })

  /* ---------------------------------------------------------------- 多端同步 */
  route('GET', '/api/v1/sync/changes', 'handler', (ctx) => {
    const access = accessOf(ctx)
    return sync.pull(user(ctx).id, query(ctx), access ? (collection) => checkSync(access, collection, 'read').ok : undefined, access ? (change) => forMember(change, access) : undefined)
  })
  // 写入（占用云端存储）需要有效会员；读取不限，会员过期后仍能看到自己的数据
  const member = (ctx: Ctx) => {
    const current = user(ctx)
    if (!service.entitlementFor(current).active) throw new CloudError('NO_ENTITLEMENT', '会员已过期，续费后才能继续同步新数据', 402)
    return current
  }
  route('POST', '/api/v1/sync/push', 'handler', (ctx) => {
    const id = member(ctx).id
    const access = accessOf(ctx)
    return access ? memberPush(id, access, authOf(ctx).session.client === 'desktop', ctx.body) : sync.push(id, ctx.body)
  })
  /** 成员写同步记录：电脑端没权限的略过并告诉它（整批拒绝会让同步卡死），网页 / 手机直接 403 */
  function memberPush(ownerId: string, access: TeamAccess, skipDenied: boolean, body: Record<string, any>) {
    const denied: Array<{ collection: string; id: string; reason: string }> = []
    const allowed: unknown[] = []
    const effective = new Map<string, Record<string, unknown>>()
    const kept = new Set<string>()
    const decisions: Array<Record<string, unknown>> = []
    for (const change of (Array.isArray(body.changes) ? body.changes : []) as Array<Record<string, unknown>>) {
      const collection = String(change?.collection || '')
      const saved = change?.deleted ? null : sync.current(ownerId, collection, String(change?.id || ''))
      // 带上这条记录：删除和修改、不同的店长命令，要的权限不一样。写空、去掉文件、移进回收站也按删除算
      const asked = losesWork(collection, saved, change?.data) ? { ...change, deleted: true } : (change ?? {})
      const check = checkSync(access, collection, 'write', asked)
      if (check.ok) {
        const reviewed = collection === SYNC_COLLECTIONS.generations && !change.deleted ? guardReview(access, saved, change) : { change, kept: false, decided: false }
        if (reviewed.kept) kept.add(`${collection}/${change.id}`)
        if (reviewed.decided) decisions.push(change)
        effective.set(`${collection}/${change.id}`, asked)
        allowed.push(reviewed.change)
      }
      else if (skipDenied) denied.push({ collection, id: String(change?.id || ''), reason: check.reason })
      else {
        service.team.logRule(access, syncRule(collection, asked).write, [change?.data], 'denied', check.reason)
        throw teamDenied(check)
      }
    }
    const result = sync.push(ownerId, { changes: allowed })
    // 同一种操作一次写多条，只记一条
    const groups = new Map<string, { rule: TeamRule; items: unknown[] }>()
    for (const item of result.applied) {
      const rule = syncRule(item.collection, effective.get(`${item.collection}/${item.id}`) ?? item).write
      if (!rule?.log) continue
      const group = groups.get(rule.log) ?? { rule, items: [] }
      group.items.push(item.data)
      groups.set(rule.log, group)
    }
    for (const { rule, items } of groups.values()) service.team.logRule(access, rule, items, 'ok')
    const done = decisions.filter((change) => result.applied.some((item) => item.collection === change.collection && item.id === change.id))
    if (done.length) service.team.logRule(access, REVIEW_RULE, done.map(({ data }) => ({ title: (data as { label?: unknown })?.label, reason: (data as { reason?: unknown })?.reason })), 'ok')
    // 审核结果没让改的：当成冲突带回去，他那边才会改回来
    result.conflicts.push(...result.applied.filter((item) => kept.has(`${item.collection}/${item.id}`)))
    // 冲突会带回云端现有内容：看不到这个集合的人不能借它读到
    const readable = (item: { collection: string }) => checkSync(access, item.collection, 'read').ok
    for (const item of result.conflicts) if (!readable(item)) denied.push({ collection: item.collection, id: item.id, reason: '云端已有更新的内容' })
    return { ...result, applied: result.applied.map((item) => forMember(item, access)), conflicts: result.conflicts.filter(readable).map((item) => forMember(item, access)), ...(denied.length ? { denied } : {}) }
  }
  // 电脑代办：网页调电脑端功能（GMV Max、达人中心），云端只在内存里转交
  // 复刻：网页和电脑端同一个页面，但在服务器复刻引擎上执行（不需要电脑开着），见 cloneEngine.ts
  route('POST', '/api/v1/relay/call', 'handler', async (ctx) => {
    const id = member(ctx).id
    const access = accessOf(ctx)
    if (!access) return await relayCall(id, null, ctx.body)
    const args = Array.isArray(ctx.body.args) ? ctx.body.args : []
    const rule = relayRule(String(ctx.body.ns || ''), String(ctx.body.method || ''), args)
    try {
      const result = await relayCall(id, access, ctx.body)
      service.team.logRule(access, rule, args, 'ok')
      return result
    } catch (error) {
      const denied = error instanceof CloudError && (error.details as { reason?: string } | undefined)?.reason === 'team_denied'
      service.team.logRule(access, rule, args, denied ? 'denied' : 'failed', (error as Error)?.message || '执行失败')
      throw error
    }
  })
  /** 网页的一次调用：服务器引擎能做的在服务器做，其余转给店主的电脑。access 为 null = 店主 */
  async function relayCall(id: string, access: TeamAccess | null, body: { ns?: string; method?: string; args?: unknown[]; target?: unknown }, expect?: RelayCall['expect']): Promise<unknown> {
    const ns = String(body.ns)
    const method = String(body.method)
    const args = Array.isArray(body.args) ? body.args : []
    const check = checkRelay(access, ns, method, args)
    if (!check.ok) throw teamDenied(check, Boolean(relayRule(ns, method, args)?.requestable))
    const scoped = needsScopedDesktop(access, ns, method, args)
    if (cloneEngine && routesToCloneEngine(cloneEngine, id, body)) {
      // 过滤只在店主电脑上做，服务器引擎的结果没有过滤
      if (scoped) throw teamDenied({ ok: false, reason: '这个功能还不能只看部分店铺或去掉利润，请找店主' })
      return await cloneEngine.call(id, ns, method, args)
    }
    const online = relay.online(id).online
    const teamOnly = needsTeamDesktop(access, ns, method, args)
    if (teamOnly && online && !relay.teamReady(id)) throw oldDesktopError()
    // 交给电脑：参数里服务器引擎的文件（复刻 / 图生视频成片）先换成电脑能下载的云端文件
    const ready = cloneEngine && online ? { ...body, args: await engineFilesToCloudRefs(cloneEngine, id, body.args) } : body
    return await relay.call(id, ready, { member: access, scoped: teamOnly, expect })
  }

  /* ---------------------------------------------------------------- 子账号与角色权限 */
  const team = service.team
  const teamRun = (ownerId: string): TeamRunner => async (access, ns, method, args, expect) =>
    ((await withTeamActor(access, () => relayCall(ownerId, access, { ns, method, args }, expect))) as { result: unknown }).result
  /** 权限改完：正在排队的代办马上按新权限重查 */
  const changed = async <T>(ctx: Ctx, work: T | Promise<T>) => {
    const result = await work
    relay.recheck(user(ctx).id)
    return result
  }
  route('GET', '/api/v1/team', 'handler', (ctx) => team.overview(user(ctx), accessOf(ctx)))
  route('POST', '/api/v1/team/members', 'handler', (ctx) => team.addMember(user(ctx), accessOf(ctx), ctx.body as any, ctx.ip))
  route('PATCH', '/api/v1/team/members/:id', 'handler', (ctx) => changed(ctx, team.patchMember(user(ctx), accessOf(ctx), ctx.params.id, ctx.body as any, ctx.ip)))
  route('POST', '/api/v1/team/roles', 'owner', (ctx) => team.addRole(user(ctx), accessOf(ctx), ctx.body, ctx.ip))
  route('PUT', '/api/v1/team/roles/:id', 'owner', (ctx) => changed(ctx, team.saveRole(user(ctx), accessOf(ctx), ctx.params.id, ctx.body, ctx.ip)))
  route('DELETE', '/api/v1/team/roles/:id', 'owner', (ctx) => changed(ctx, team.removeRole(user(ctx), accessOf(ctx), ctx.params.id, ctx.ip)))
  route('GET', '/api/v1/team/logs', 'handler', (ctx) => team.logs(user(ctx), accessOf(ctx), query(ctx)))
  route('POST', '/api/v1/team/logs', 'self', (ctx) => team.report(accessOf(ctx), ctx.body, service.isGuardedDesktop(self(ctx), authOf(ctx).session)))
  route('GET', '/api/v1/team/requests', 'handler', (ctx) => team.requests(user(ctx), accessOf(ctx), ctx.url.searchParams.get('status')))
  route('POST', '/api/v1/team/requests', 'handler', (ctx) => team.submitRequest(accessOf(ctx), ctx.body, teamRun(member(ctx).id)))
  route('POST', '/api/v1/team/requests/:id/approve', 'handler', (ctx) => team.decideRequest(member(ctx), accessOf(ctx), ctx.params.id, true, ctx.body.reason, teamRun(user(ctx).id)))
  route('POST', '/api/v1/team/requests/:id/reject', 'handler', (ctx) => team.decideRequest(user(ctx), accessOf(ctx), ctx.params.id, false, ctx.body.reason, teamRun(user(ctx).id)))
  route('GET', '/api/v1/relay/status', 'self', (ctx) => relay.online(user(ctx).id))
  // 发布接口：API Key 把云端视频交给电脑端发布中心，由 GeeLark 云手机发到社媒（见 publishApi.ts）
  const publish = createPublishApi(relay)
  route('GET', '/api/v1/publish/accounts', 'owner', (ctx) => publish.accounts(member(ctx).id), { apiKey: true })
  route('POST', '/api/v1/publish/posts', 'owner', (ctx) => publish.create(member(ctx).id, ctx.body), { apiKey: true })
  route('GET', '/api/v1/publish/posts', 'owner', (ctx) => publish.list(member(ctx).id, String(ctx.url.searchParams.get('ids') || '').split(',')), { apiKey: true })
  route('GET', '/api/v1/relay/next', 'owner', (ctx) => relay.next(member(ctx).id, Number(ctx.url.searchParams.get('wait')) || undefined, ctx.url.searchParams.get('team') === '1'))
  // Large results allowed: the body is read raw (custom size), so parse it here.
  route('POST', '/api/v1/relay/result', 'owner', (ctx) => relay.result(member(ctx).id, parseJsonBody(ctx.bodyBuffer)), { maxBodyBytes: 16 * 1024 * 1024 })
  route('GET', '/api/v1/sync/usage', 'self', (ctx) => sync.usage(user(ctx).id))
  route('PUT', '/api/v1/files', UPLOAD, (ctx) => sync.uploadFile(member(ctx).id, ctx.bodyBuffer, String(ctx.req.headers['content-type'] || '')), { maxBodyBytes: SYNC_MAX_FILE_BYTES, apiKey: true })
  /** 成员能不能取这种文件；店主都能 */
  const canReadFile = (ctx: Ctx, mime: string) => !isSheet(mime) || canSwitch(accessOf(ctx), 'exportDelete')
  route('GET', '/api/v1/files/:id', SEE_FILES, (ctx) => {
    const access = accessOf(ctx)
    if (access && !canReadFile(ctx, sync.fileInfo(user(ctx).id, ctx.params.id).mime)) throw teamDenied(checkTeamRule(access, { switches: ['exportDelete'] }) as Extract<TeamCheck, { ok: false }>)
    const file = sync.readFile(user(ctx).id, ctx.params.id)
    // Content-addressed: the bytes behind an id never change.
    return raw(200, file.body, file.mime, { 'Cache-Control': 'private, max-age=31536000, immutable' })
  }, { apiKey: true })

  /* ---------------------------------------------------------------- AI 网关（手机 App） */
  route('POST', '/api/v1/ai/chat', TEAM_AI_RULE, (ctx) => ai.chat(member(ctx).id, ctx.body as any))
  route('GET', '/api/v1/ai/usage', 'self', (ctx) => ai.usage(user(ctx).id), { apiKey: true })
  /* ---------------------------------------------------------------- AI 修图 · 批量换景 */
  if (sceneSwap) {
    const base = '/api/v1/scene-swap'
    route('GET', `${base}/info`, SEE_CREATE, (ctx) => {
      const current = user(ctx)
      const image = service.billing.summary(current).usage.find((item) => item.capability === 'image')
      const free = !image || image.rule.mode === 'unlimited' || (image.rule.mode === 'free_then_credits' && image.freeUsed < image.rule.freePerMonth)
      return sceneSwap.info(current.id, free ? 0 : image.points)
    })
    route('POST', `${base}/scenes`, { ...EDIT_CREATE, log: '添加换景场景' }, (ctx) => ({ scene: sceneSwap.addScene(member(ctx).id, ctx.body) }))
    route('DELETE', `${base}/scenes/:id`, { ...EDIT_CREATE, switches: ['exportDelete'], log: '删除换景场景' }, (ctx) => sceneSwap.removeScene(user(ctx).id, ctx.params.id))
    route('POST', `${base}/models`, { ...EDIT_CREATE, log: '添加换景模特' }, (ctx) => ({ model: sceneSwap.addModel(member(ctx).id, ctx.body) }))
    route('DELETE', `${base}/models/:id`, { ...EDIT_CREATE, switches: ['exportDelete'], log: '删除换景模特' }, (ctx) => sceneSwap.removeModel(user(ctx).id, ctx.params.id))
    route('GET', `${base}/batches`, SEE_CREATE, (ctx) => ({ batches: sceneSwap.list(user(ctx).id) }))
    route('POST', `${base}/batches`, { ...TEAM_AI_RULE, log: '批量换景' }, (ctx) => ({ batch: sceneSwap.create(member(ctx).id, ctx.body as any) }))
    route('GET', `${base}/batches/:id`, SEE_CREATE, (ctx) => ({ batch: sceneSwap.get(user(ctx).id, ctx.params.id) }))
    route('DELETE', `${base}/batches/:id`, { ...EDIT_CREATE, switches: ['exportDelete'], log: '删除换景批次' }, (ctx) => sceneSwap.remove(user(ctx).id, ctx.params.id))
    for (const action of ['run', 'pause', 'resume', 'retrial'] as const) {
      route('POST', `${base}/batches/:id/${action}`, action === 'pause' ? EDIT_CREATE : TEAM_AI_RULE, (ctx) => ({ batch: sceneSwap[action](member(ctx).id, ctx.params.id) }))
    }
    route('POST', `${base}/batches/:id/items/:itemId/redo`, TEAM_AI_RULE, (ctx) => ({ batch: sceneSwap.redo(member(ctx).id, ctx.params.id, ctx.params.itemId, ctx.body) }))
    route('POST', `${base}/batches/:id/items/:itemId/accept`, EDIT_CREATE, (ctx) => ({ batch: sceneSwap.accept(member(ctx).id, ctx.params.id, ctx.params.itemId) }))
    route('POST', `${base}/batches/:id/items/:itemId/reject`, EDIT_CREATE, (ctx) => ({ batch: sceneSwap.reject(user(ctx).id, ctx.params.id, ctx.params.itemId) }))
    route('GET', '/api/v1/admin/scenes', 'admin', (ctx) => (admin(ctx), { scenes: sceneSwap.systemScenes() }))
    route('POST', '/api/v1/admin/scenes', 'admin', (ctx) => ({ scene: sceneSwap.addScene(admin(ctx).user.id, ctx.body, true) }))
    route('DELETE', '/api/v1/admin/scenes/:id', 'admin', (ctx) => sceneSwap.removeScene(admin(ctx).user.id, ctx.params.id, true))
    route('GET', '/api/v1/admin/models', 'admin', (ctx) => (admin(ctx), { models: sceneSwap.systemModels() }))
    route('POST', '/api/v1/admin/models', 'admin', (ctx) => ({ model: sceneSwap.addModel(admin(ctx).user.id, ctx.body, true) }))
    route('DELETE', '/api/v1/admin/models/:id', 'admin', (ctx) => sceneSwap.removeModel(admin(ctx).user.id, ctx.params.id, true))
    route('PUT', '/api/v1/admin/files', 'admin', (ctx) => sync.uploadFile(admin(ctx).user.id, ctx.bodyBuffer, String(ctx.req.headers['content-type'] || '')), { maxBodyBytes: SYNC_MAX_FILE_BYTES })
    route('GET', '/api/v1/admin/files/:id', 'admin', (ctx) => {
      const file = sync.readFile(admin(ctx).user.id, ctx.params.id)
      return raw(200, file.body, file.mime)
    })
  }

  route('POST', '/api/v1/ai/jobs', TEAM_AI_RULE, (ctx) => ({ job: generation.create(member(ctx).id, ctx.body as any) }), { apiKey: true })
  route('GET', '/api/v1/ai/jobs', SEE_CREATE, (ctx) => generation.list(user(ctx).id, String(ctx.url.searchParams.get('ids') || '').split(',')), { apiKey: true })
  route('GET', '/api/v1/ai/jobs/:id', SEE_CREATE, (ctx) => ({ job: generation.get(user(ctx).id, ctx.params.id) }), { apiKey: true })
  // 上架助手导出 Excel：图片的对外链接
  // 网页显示自己的图片 / 视频用的签名链接
  route('POST', '/api/v1/sync/file-links', SEE_FILES, (ctx) => {
    const access = accessOf(ctx)
    return generation.fileLinks(user(ctx).id, ctx.body as any, access ? { id: access.memberId, canRead: (mime) => canReadFile(ctx, mime) } : undefined)
  })
  // 平台下载参考图用的签名链接（不需要登录，靠签名和有效期）
  route('GET', '/api/v1/public-files/:id', 'public', (ctx) => {
    const userId = generation.verifyPublicLink(ctx.params.id, query(ctx))
    // 给成员的链接：人停用了、换了店就不能再看
    const memberId = ctx.url.searchParams.get('m')
    if (memberId && !team.accessOf(userId, memberId)) throw new CloudError('FORBIDDEN', '链接已失效', 403)
    return fileResponse(sync.fileInfo(userId, ctx.params.id), { 'Cache-Control': 'private, max-age=600' })
  })

  /* ---------------------------------------------------------------- 订单 / 兑换 */
  route('POST', '/api/v1/orders', 'owner', async (ctx) => ({ order: await service.createOrder(user(ctx), ctx.body as any) }))
  route('GET', '/api/v1/orders', 'owner', (ctx) => service.listOwnOrders(user(ctx), ctx.url.searchParams.get('page'), ctx.url.searchParams.get('pageSize')))
  route('GET', '/api/v1/orders/:orderNo', 'owner', async (ctx) => ({ order: await service.getOwnOrder(user(ctx), ctx.params.orderNo) }))
  route('POST', '/api/v1/orders/:orderNo/mock-pay', 'owner', (ctx) => ({ order: service.mockPay(user(ctx), ctx.params.orderNo) }))
  route('POST', '/api/v1/redeem', 'owner', (ctx) => service.redeemDetailed(user(ctx), ctx.body.code, ctx.ip))

  /* ---------------------------------------------------------------- 点数计费 */
  route('GET', '/api/v1/pricing', 'public', () => service.billing.pricing())
  route('GET', '/api/v1/credits', { switches: ['spendPoints'] }, (ctx) => {
    const page = Math.max(1, Number.parseInt(String(ctx.url.searchParams.get('page') || '1'), 10) || 1)
    const credits = service.billing.credits(user(ctx), page, 20)
    // 流水里有店主的充值和别人的用量：成员只看余额和价格
    return accessOf(ctx) ? { ...credits, ledger: { items: [], total: 0, page, pageSize: 20 } } : credits
  }, { apiKey: true })
  // 电脑端 / 服务器复刻引擎每次向 AI 平台发起视频 / 图片生成前冻结点数，结束后结算
  route('POST', '/api/v1/usage/hold', TEAM_AI_RULE, (ctx) => ({ hold: service.billing.hold(user(ctx).id, ctx.body as any, { origin: 'client' }) }))
  route('POST', '/api/v1/usage/holds/:id/settle', TEAM_AI_RULE, (ctx) => ({
    hold: service.billing.settle(user(ctx).id, ctx.params.id, ctx.body.ok === true, String(ctx.body.reason || '')),
  }))

  /* ---------------------------------------------------------------- 支付回调（不鉴权，靠验签） */
  route('POST', '/api/v1/pay/notify/wechat', 'public', (ctx) => {
    const h = (name: string) => String(ctx.req.headers[name] || '')
    const result = service.handleWechatNotify(
      { timestamp: h('wechatpay-timestamp'), nonce: h('wechatpay-nonce'), signature: h('wechatpay-signature'), serial: h('wechatpay-serial') },
      ctx.rawBody,
    )
    return raw(result.status, result.body, 'application/json; charset=utf-8')
  })
  route('POST', '/api/v1/pay/notify/alipay', 'public', (ctx) => raw(200, service.handleAlipayNotify(ctx.rawBody)))

  /* ---------------------------------------------------------------- 管理后台 */
  route('GET', '/api/v1/admin/stats', 'admin', (ctx) => (admin(ctx), { stats: service.admin.stats(), channels: service.admin.channels() }))
  route('GET', '/api/v1/admin/users', 'admin', (ctx) => (admin(ctx), service.admin.listUsers(query(ctx))))
  route('POST', '/api/v1/admin/users', 'admin', async (ctx) => service.admin.createUser(admin(ctx), ctx.body as any))
  route('GET', '/api/v1/admin/users/:id', 'admin', (ctx) => (admin(ctx), service.admin.userDetail(ctx.params.id)))
  route('PATCH', '/api/v1/admin/users/:id', 'admin', async (ctx) => service.admin.patchUser(admin(ctx), ctx.params.id, ctx.body as any))
  route('DELETE', '/api/v1/admin/users/:id/devices/:deviceId', 'admin', (ctx) => service.admin.revokeDevice(admin(ctx), ctx.params.id, ctx.params.deviceId))
  route('GET', '/api/v1/admin/plans', 'admin', (ctx) => (admin(ctx), { plans: service.admin.listPlans() }))
  route('PUT', '/api/v1/admin/plans/:code', 'admin', (ctx) => ({ plan: service.admin.upsertPlan(admin(ctx), { ...ctx.body, code: ctx.params.code }) }))
  route('GET', '/api/v1/admin/orders', 'admin', (ctx) => (admin(ctx), service.admin.listOrders(query(ctx))))
  route('POST', '/api/v1/admin/orders/:orderNo/refund', 'admin', (ctx) => ({
    order: service.admin.refundOrder(admin(ctx), ctx.params.orderNo, { revokeDays: Boolean(ctx.body.revokeDays), note: ctx.body.note }),
  }))
  route('GET', '/api/v1/admin/redeem-codes', 'admin', (ctx) => (admin(ctx), service.admin.listRedeemCodes(query(ctx))))
  route('POST', '/api/v1/admin/redeem-codes', 'admin', (ctx) => service.admin.generateRedeemCodes(admin(ctx), ctx.body as any))
  route('GET', '/api/v1/admin/redeem-batches/:batchId', 'admin', (ctx) => (admin(ctx), service.admin.exportRedeemBatch(ctx.params.batchId)))
  route('PATCH', '/api/v1/admin/redeem-batches/:batchId', 'admin', (ctx) => service.admin.setRedeemBatchStatus(admin(ctx), ctx.params.batchId, ctx.body.status === 'disabled' ? 'disabled' : 'unused'))
  route('POST', '/api/v1/admin/users/:id/credits', 'admin', (ctx) => service.admin.adjustCredits(admin(ctx), ctx.params.id, ctx.body as any))
  /* 电商数据接口（JustOneAPI）：令牌在服务器，记账 + 共享缓存 + 扣点 */
  const needJustone = () => {
    if (!justone) throw new CloudError('NOT_FOUND', '云端没有启用电商数据接口', 404)
    return justone
  }
  route('GET', '/api/v1/justone/prices', { features: ['research'] }, (ctx) => (user(ctx), needJustone().prices()))
  route('GET', '/api/v1/justone/usage', { features: ['research'] }, (ctx) => needJustone().usage(user(ctx).id))
  route('POST', '/api/v1/justone/call', { features: ['research'], level: 'edit', switches: ['spendPoints'], log: '读取电商数据' }, async (ctx) => {
    const client = String(ctx.req?.headers?.['x-vg-client'] || 'desktop')
    return await needJustone().call(user(ctx).id, ctx.body as any, client === 'web' || client === 'mobile' ? client : 'desktop')
  })
  route('GET', '/api/v1/admin/justone', 'admin', (ctx) => (admin(ctx), needJustone().adminSettings()))
  route('PUT', '/api/v1/admin/justone', 'admin', (ctx) => needJustone().saveSettings(ctx.body, admin(ctx).user.id))
  route('GET', '/api/v1/admin/justone/stats', 'admin', (ctx) => (admin(ctx), needJustone().adminStats(ctx.url.searchParams.get('days'))))
  route('GET', '/api/v1/admin/billing', 'admin', (ctx) => (admin(ctx), service.admin.billing()))
  route('PUT', '/api/v1/admin/billing/defaults', 'admin', (ctx) => service.admin.saveBillingDefaults(admin(ctx), ctx.body))
  route('POST', '/api/v1/admin/billing/models', 'admin', (ctx) => service.admin.upsertModel(admin(ctx), ctx.body))
  route('DELETE', '/api/v1/admin/billing/models/:id', 'admin', (ctx) => service.admin.deleteModel(admin(ctx), ctx.params.id))
  route('GET', '/api/v1/admin/billing/usage', 'admin', (ctx) => (admin(ctx), service.admin.usageStats(ctx.url.searchParams.get('days'))))
  route('PATCH', '/api/v1/admin/redeem-codes/:code', 'admin',(ctx) => ({ code: service.admin.setRedeemStatus(admin(ctx), ctx.params.code, ctx.body.status === 'disabled' ? 'disabled' : 'unused') }))
  route('GET', '/api/v1/admin/config', 'admin', (ctx) => (admin(ctx), { entries: service.admin.listConfig() }))
  route('PUT', '/api/v1/admin/config/:key', 'admin', (ctx) => ({ entry: service.admin.upsertConfig(admin(ctx), { value: ctx.body.value, scope: ctx.body.scope, description: ctx.body.description, key: ctx.params.key }) }))
  route('DELETE', '/api/v1/admin/config/:key', 'admin', (ctx) => (service.admin.deleteConfig(admin(ctx), ctx.params.key), {}))
  route('GET', '/api/v1/admin/software-settings', 'admin', (ctx) => (admin(ctx), service.admin.getManagedSettings()))
  route('PUT', '/api/v1/admin/software-settings', 'admin', (ctx) => service.admin.saveManagedSettings(admin(ctx), ctx.body.settings))
  route('POST', '/api/v1/admin/software-settings/reveal', 'admin', (ctx) => service.admin.revealManagedSecret(admin(ctx), ctx.body.field))
  /* 用户数据（只读，仅超级管理员；查看留痕，同一人看同一用户 10 分钟内只记一次） */
  if (adminData) {
    const viewed = new Map<string, number>()
    const superAdmin = (ctx: Ctx, target: string, what: string) => {
      const current = service.authenticate(ctx.token, { admin: true, superAdmin: true }).user
      if (current.mustChangePassword) throw new CloudError('FORBIDDEN', '请先修改初始密码再使用管理后台', 403, { reason: 'password_change_required' })
      const actor = { user: current, ip: ctx.ip }
      const key = `${current.id}:${target}:${what}`
      const t = Date.now()
      if ((viewed.get(key) ?? 0) < t - 10 * 60 * 1000) {
        viewed.set(key, t)
        if (viewed.size > 5000) viewed.clear()
        service.admin.audit(actor, 'admin.userdata.view', target, { what })
      }
      return actor
    }
    route('GET', '/api/v1/admin/users/:id/data/summary', 'admin', (ctx) => (superAdmin(ctx, ctx.params.id, 'summary'), { summary: adminData.summary(ctx.params.id) }))
    route('GET', '/api/v1/admin/users/:id/data/records', 'admin', (ctx) => (superAdmin(ctx, ctx.params.id, `records:${ctx.url.searchParams.get('collection') || ''}`), adminData.records(ctx.params.id, query(ctx))))
    route('GET', '/api/v1/admin/users/:id/data/files', 'admin', (ctx) => (superAdmin(ctx, ctx.params.id, 'files'), adminData.files(ctx.params.id, query(ctx))))
    route('GET', '/api/v1/admin/generations', 'admin', (ctx) => (superAdmin(ctx, ctx.url.searchParams.get('userId') || '*', 'generations'), adminData.generations(query(ctx))))
    route('POST', '/api/v1/admin/file-links', 'admin', (ctx) => (superAdmin(ctx, '*', 'files'), adminData.fileLinks(ctx.body)))
  }
  route('GET', '/api/v1/admin/audit', 'admin', (ctx) => (admin(ctx), service.admin.listAudit(query(ctx))))

  function applyCors(req: http.IncomingMessage, res: http.ServerResponse) {
    const origin = String(req.headers.origin || '')
    if (origin && config.corsOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
      res.setHeader('Access-Control-Max-Age', '600')
    }
  }

  function sendJson(res: http.ServerResponse, status: number, payload: unknown) {
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify(payload))
  }

  /** 登录 → 查成员权限 → 带着「是谁」执行 → 成员的操作记一条 */
  async function runRoute(ctx: Ctx, rule: RouteTeam, handler: Handler) {
    if (rule === 'public' || rule === 'admin') return await handler(ctx)
    const auth = authOf(ctx)
    const { access } = auth
    if (!access) {
      // 服务器引擎用店主的会话替成员干活时，请求头里带着是谁（只用来记点数，不影响权限）
      return await withTeamActor(service.billing.actorFromHeader(auth.owner.id, ctx.req.headers[TEAM_MEMBER_HEADER]), async () => await handler(ctx))
    }
    if (auth.user.mustChangePassword && rule !== 'account') throw new CloudError('FORBIDDEN', '第一次登录要先改密码', 403, { reason: 'password_change_required' })
    const logged = typeof rule === 'object' ? rule : null
    const check = checkRoute(access, rule)
    if (!check.ok) {
      service.team.logRule(access, logged, [], 'denied', check.reason)
      throw teamDenied(check)
    }
    try {
      const result = await withTeamActor(access, async () => await handler(ctx))
      service.team.logRule(access, logged, [ctx.body], 'ok')
      return result
    } catch (error) {
      service.team.logRule(access, logged, [ctx.body], 'failed', (error as Error)?.message || '执行失败')
      throw error
    }
  }

  const webApp = createWebApp(config.webAppDir)

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const pathname = new URL(req.url || '/', 'http://cloud.local').pathname
      if (await webApp(req, res, pathname)) return
      // 电脑端 AI 请求代理（自己处理请求体与流式响应，不走下面的 JSON 路由）
      if (aiProxy && (await aiProxy.handle(req, res, pathname))) return
    } catch (error) {
      console.error('[cloud] 网页版文件读取失败', error)
      if (!res.headersSent) {
        res.statusCode = 500
        res.end()
      }
      return
    }
    applyCors(req, res)
    if (req.method === 'OPTIONS') {
      res.statusCode = 204
      res.end()
      return
    }
    try {
      const url = new URL(req.url || '/', 'http://cloud.local')
      const method = String(req.method || 'GET').toUpperCase()
      let matched: { handler: Handler; team: RouteTeam; params: Record<string, string>; options: RouteOptions } | null = null
      let pathMatched = false
      for (const r of routes) {
        const m = r.pattern.exec(url.pathname)
        if (!m) continue
        pathMatched = true
        if (r.method !== method) continue
        let params: Record<string, string>
        try {
          params = Object.fromEntries(r.keys.map((key, i) => [key, decodeURIComponent(m[i + 1])]))
        } catch {
          throw badRequest('网址格式错误')
        }
        matched = { handler: r.handler, team: r.team, options: r.options, params }
        break
      }
      if (!matched) {
        sendJson(res, pathMatched ? 405 : 404, { ok: false, code: 'NOT_FOUND', error: pathMatched ? '方法不允许' : '接口不存在' })
        return
      }
      const bodyBuffer = method === 'GET' || method === 'HEAD' ? Buffer.alloc(0) : await readBody(req, matched.options.maxBodyBytes)
      const rawBody = matched.options.maxBodyBytes ? '' : bodyBuffer.toString('utf8')
      let body: Record<string, any> = {}
      const contentType = String(req.headers['content-type'] || '')
      if (rawBody && contentType.includes('application/json')) {
        try {
          const parsed = JSON.parse(rawBody)
          body = parsed && typeof parsed === 'object' ? parsed : {}
        } catch {
          throw badRequest('JSON 格式错误')
        }
      }
      const auth = String(req.headers.authorization || '')
      const ctx: Ctx = {
        req,
        url,
        params: matched.params,
        ip: clientIp(req, config.trustProxy),
        token: auth.startsWith('Bearer ') ? auth.slice(7).trim() || null : null,
        rawBody,
        bodyBuffer,
        body,
        auth: null,
      }
      if (ctx.token?.startsWith(API_KEY_PREFIX) && !matched.options.apiKey) throw new CloudError('FORBIDDEN', 'API Key 不能调用这个接口', 403)
      const result = await runRoute(ctx, matched.team, matched.handler)
      if (result && typeof result === 'object' && (result as FileResponse).__file) {
        sendFile(req, res, result as FileResponse)
        return
      }
      if (result && typeof result === 'object' && (result as RawResponse).__raw) {
        const r = result as RawResponse
        res.statusCode = r.status
        res.setHeader('Content-Type', r.contentType)
        for (const [name, value] of Object.entries(r.headers || {})) res.setHeader(name, value)
        res.end(r.body)
        return
      }
      sendJson(res, 200, { ok: true, ...(result as object) })
    } catch (error) {
      if (error instanceof CloudError) {
        sendJson(res, error.status, { ok: false, code: error.code, error: error.message, details: error.details })
        return
      }
      console.error('[cloud] 未处理的错误', error)
      sendJson(res, 500, { ok: false, code: 'INTERNAL', error: '服务器内部错误' })
    }
  }

  /** 给测试核对：每条路由登记了什么权限 */
  handle.routes = routes.map(({ method, path, team: rule }) => ({ method, path, team: rule }))
  return handle
}
