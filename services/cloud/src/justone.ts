import { randomUUID } from 'node:crypto'
import {
  JUSTONE_DEFAULT_BASE_URL,
  JUSTONE_ERROR_TEXT,
  justoneCacheKey,
  justonePoints,
  normalizeJustonePath,
  normalizeJustoneSettings,
  type JustoneAdminStats,
  type JustoneCallInput,
  type JustoneCallResult,
  type JustonePricesResponse,
  type JustoneSettings,
  type JustoneUsageSummary,
} from '../../../src/shared/justone'
import type { BillingService } from './billing'
import { transaction, type CloudDb } from './db'
import type { CloudRepo } from './repo'
import { CloudError, badRequest } from './security'
import { currentTeamActor } from './teamContext'
import { assertMemberShare, memberShare } from './memberQuota'

/**
 * JustOneAPI 数据接口网关：令牌在服务器、按单价表记账、全用户共享缓存、按成本扣点。
 * 账本 justone_calls 每次调用一条（含缓存命中，cost=0），后台按它统计花费。
 */

const SETTINGS_KEY = 'justone.settings'
const DAY = 24 * 60 * 60 * 1000
const MAX_CACHE_BYTES = 4 * 1024 * 1024
type Row = Record<string, any>

const chinaDay = (t: number) => new Date(t + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
const chinaDayStart = (t: number) => Date.parse(`${chinaDay(t)}T00:00:00+08:00`)
const chinaMonthStart = (t: number) => Date.parse(`${chinaDay(t).slice(0, 7)}-01T00:00:00+08:00`)

export function maskToken(token: string) {
  if (!token) return ''
  return token.length <= 8 ? '••••' : `${token.slice(0, 4)}••••${token.slice(-4)}`
}

export function createJustoneService(deps: { db: CloudDb; repo: CloudRepo; billing: BillingService; now: () => number; fetchImpl?: typeof fetch; baseUrl?: string }) {
  const { db, repo, now } = deps
  const doFetch = deps.fetchImpl ?? fetch
  const baseUrl = (deps.baseUrl || process.env.CLOUD_JUSTONE_BASE_URL || JUSTONE_DEFAULT_BASE_URL).replace(/\/+$/, '')

  db.exec(`
    CREATE TABLE IF NOT EXISTS justone_calls (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      path TEXT NOT NULL,
      cache_key TEXT NOT NULL,
      fen REAL NOT NULL DEFAULT 0,
      list_fen REAL NOT NULL DEFAULT 0,
      points INTEGER NOT NULL DEFAULT 0,
      cached INTEGER NOT NULL DEFAULT 0,
      code INTEGER NOT NULL DEFAULT 0,
      message TEXT NOT NULL DEFAULT '',
      feature TEXT NOT NULL DEFAULT '',
      client TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_justone_calls_time ON justone_calls(created_at);
    CREATE INDEX IF NOT EXISTS idx_justone_calls_user ON justone_calls(user_id, created_at);
    CREATE TABLE IF NOT EXISTS justone_cache (
      cache_key TEXT PRIMARY KEY,
      path TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_justone_cache_expires ON justone_cache(expires_at);
  `)

  // 哪个成员读的、折算多少点（店主不限量时也记，成员的每日上限要用）
  const columns = new Set((db.prepare('PRAGMA table_info(justone_calls)').all() as Row[]).map((row) => String(row.name)))
  if (!columns.has('member_id')) db.exec('ALTER TABLE justone_calls ADD COLUMN member_id TEXT')
  if (!columns.has('member_points')) db.exec('ALTER TABLE justone_calls ADD COLUMN member_points INTEGER NOT NULL DEFAULT 0')
  deps.billing.addMemberUsage('justone', (ownerId, memberId, since) =>
    Number((db.prepare('SELECT COALESCE(SUM(member_points), 0) AS n FROM justone_calls WHERE user_id = ? AND member_id = ? AND created_at >= ?').get(ownerId, memberId, since) as Row).n),
  )

  function readSettings(): JustoneSettings {
    const entry = repo.listConfig('private').find((item) => item.key === SETTINGS_KEY)
    const settings = normalizeJustoneSettings(entry?.value)
    if (!settings.token && process.env.CLOUD_JUSTONE_TOKEN) settings.token = process.env.CLOUD_JUSTONE_TOKEN.trim()
    return settings
  }

  /** 后台保存：令牌传空或掩码时保留原来的 */
  function saveSettings(input: unknown, actorId: string) {
    const previous = readSettings()
    const next = normalizeJustoneSettings(input)
    const raw = String((input as Row)?.token ?? '')
    if (!raw || raw.includes('••')) next.token = previous.token
    repo.upsertConfig({ key: SETTINGS_KEY, value: next, scope: 'private', description: 'JustOneAPI 数据接口', updatedBy: actorId, now: now() })
    return adminSettings()
  }

  function adminSettings() {
    const settings = readSettings()
    return { ...settings, token: maskToken(settings.token), hasToken: Boolean(settings.token) }
  }

  function prices(): JustonePricesResponse {
    const settings = readSettings()
    return {
      configured: settings.enabled && Boolean(settings.token),
      pointsPerYuan: settings.pointsPerYuan,
      prices: settings.endpoints
        .filter((item) => item.enabled)
        .map((item) => ({ path: item.path, label: item.label, fen: item.fen, points: justonePoints(item.fen, settings.pointsPerYuan), cacheHours: item.cacheHours })),
    }
  }

  function record(row: { userId: string; path: string; key: string; fen: number; listFen: number; points: number; memberPoints?: number; cached: boolean; code: number; message: string; feature: string; client: string }) {
    const id = `jo_${randomUUID().replace(/-/g, '')}`
    db.prepare(
      'INSERT INTO justone_calls (id, user_id, path, cache_key, fen, list_fen, points, cached, code, message, feature, client, created_at, member_id, member_points) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(id, row.userId, row.path, row.key.slice(0, 500), row.fen, row.listFen, row.points, row.cached ? 1 : 0, row.code, row.message.slice(0, 300), row.feature.slice(0, 40), row.client.slice(0, 20), now(), currentTeamActor()?.memberId ?? null, currentTeamActor() ? (row.memberPoints ?? 0) : 0)
    return id
  }

  function spentToday(userId: string, memberId?: string) {
    const row = db.prepare(`SELECT COALESCE(SUM(fen), 0) AS fen FROM justone_calls WHERE user_id = ? AND created_at >= ?${memberId ? ' AND member_id = ?' : ''}`).get(userId, chinaDayStart(now()), ...(memberId ? [memberId] : [])) as Row
    return Number(row.fen)
  }
  /** 成员正在等结果、还没记账的钱（分）：同时点很多次也不能超 */
  const pendingFen = new Map<string, number>()

  async function call(userId: string, input: JustoneCallInput, client = 'desktop'): Promise<JustoneCallResult> {
    const settings = readSettings()
    if (!settings.enabled || !settings.token) throw new CloudError('NOT_CONFIGURED', '管理员还没有配置电商数据接口（JustOneAPI 令牌），暂时不能读取平台数据', 503)
    const path = normalizeJustonePath(input?.path)
    const endpoint = settings.endpoints.find((item) => item.path === path && item.enabled)
    if (!endpoint) throw new CloudError('FORBIDDEN', `云端没有开放这个数据接口（${input?.path ?? ''}）`, 403)
    const params: Record<string, string> = {}
    for (const [key, value] of Object.entries(input.params || {})) {
      if (key === 'token' || value === undefined || value === null || value === '') continue
      if (!/^[A-Za-z0-9_]{1,40}$/.test(key)) throw badRequest(`参数名不合法：${key}`)
      params[key] = String(value).slice(0, 2000)
    }
    const body = endpoint.method === 'POST' ? (input.body && typeof input.body === 'object' ? input.body : {}) : undefined
    if (body && JSON.stringify(body).length > 400_000) throw badRequest('请求内容太大')
    const key = justoneCacheKey(path, params, body)
    const feature = String(input.feature || '')

    // 1. 共享缓存
    if (endpoint.cacheHours > 0) {
      const hit = db.prepare('SELECT body FROM justone_cache WHERE cache_key = ? AND expires_at > ?').get(key, now()) as Row | undefined
      if (hit) {
        record({ userId, path, key, fen: 0, listFen: endpoint.fen, points: 0, cached: true, code: 0, message: '', feature, client })
        return { data: JSON.parse(String(hit.body)), cost: { fen: 0, points: 0, cached: true } }
      }
    }

    // 2. 额度与点数：先看够不够，成功后再扣（失败 JustOneAPI 不收钱，我们也不扣）
    const unlimited = deps.billing.isUnlimited(userId)
    const memberPoints = justonePoints(endpoint.fen, settings.pointsPerYuan)
    const points = unlimited ? 0 : memberPoints
    if (!unlimited && settings.dailyLimitYuan > 0 && spentToday(userId) + endpoint.fen > settings.dailyLimitYuan * 100) {
      throw new CloudError('RATE_LIMITED', `今天的电商数据费用已到上限（¥${settings.dailyLimitYuan}），请明天再试或联系客服`, 429, { limitYuan: settings.dailyLimitYuan })
    }
    if (points > 0) {
      const balance = deps.billing.balance(userId)
      if (balance < points) throw new CloudError('INSUFFICIENT_CREDITS', `点数不足：读取这页数据需要 ${points} 点，当前剩余 ${balance} 点`, 402, { needed: points, balance })
    }

    const forward = async (): Promise<JustoneCallResult> => {
      // 3. 转发
      const target = new URL(`${baseUrl}${path}`)
      for (const [name, value] of Object.entries(params)) target.searchParams.set(name, value)
      target.searchParams.set('token', settings.token)
      let json: Row | null = null
      try {
        const res = await doFetch(target, {
          method: endpoint.method,
          headers: body ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(120_000),
        })
        const text = await res.text()
        try {
          json = JSON.parse(text)
        } catch {
          json = null
        }
        if (!json || typeof json !== 'object') {
          record({ userId, path, key, fen: 0, listFen: endpoint.fen, points: 0, cached: false, code: -res.status || -1, message: text.slice(0, 200), feature, client })
          throw new CloudError('UPSTREAM', `电商数据接口返回异常（HTTP ${res.status}）`, 502)
        }
      } catch (error) {
        if (error instanceof CloudError) throw error
        record({ userId, path, key, fen: 0, listFen: endpoint.fen, points: 0, cached: false, code: -1, message: String((error as Error)?.message ?? error), feature, client })
        throw new CloudError('UPSTREAM', `连接电商数据接口失败：${(error as Error)?.message ?? error}`, 502)
      }
      const code = Number(json.code)
      if (code !== 0) {
        const message = JUSTONE_ERROR_TEXT[code] || String(json.message || `错误码 ${code}`)
        record({ userId, path, key, fen: 0, listFen: endpoint.fen, points: 0, cached: false, code, message, feature, client })
        const status = code === 302 || code === 303 ? 429 : code === 400 || code === 202 ? 400 : code === 404 ? 404 : 502
        throw new CloudError('UPSTREAM', message, status, { code })
      }

      // 4. 成功：记账、扣点、写缓存
      const data = json.data ?? null
      transaction(db, () => {
        const id = record({ userId, path, key, fen: endpoint.fen, listFen: endpoint.fen, points, memberPoints, cached: false, code: 0, message: '', feature, client })
        if (points > 0) deps.billing.applyCreditsInTx({ userId, delta: -points, kind: 'charge', ref: id, note: `电商数据 ${endpoint.label}`, actorUserId: currentTeamActor()?.memberId, clampAtZero: true })
      })
      if (endpoint.cacheHours > 0 && data !== null) {
        const text = JSON.stringify(data)
        if (text.length <= MAX_CACHE_BYTES) {
          db.prepare('INSERT OR REPLACE INTO justone_cache (cache_key, path, body, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(key, path, text, now(), now() + endpoint.cacheHours * 60 * 60 * 1000)
        }
      }
      return { data, cost: { fen: endpoint.fen, points, cached: false } }
    }

    // 成员：要有「花点数」，并先占住今天的额度，两次一起来不会都过
    const memberId = currentTeamActor()?.memberId
    const waiting = () => pendingFen.get(memberId!) ?? 0
    if (memberId) assertMemberShare(spentToday(userId, memberId) + waiting(), memberShare(settings.dailyLimitYuan * 100), '电商数据费用', '元', endpoint.fen)
    const release = deps.billing.reserveMemberPoints(userId, memberPoints)
    if (memberId) pendingFen.set(memberId, waiting() + endpoint.fen)
    try {
      return await forward()
    } finally {
      release()
      if (memberId) pendingFen.set(memberId, Math.max(0, waiting() - endpoint.fen))
    }
  }

  function usage(userId: string): JustoneUsageSummary {
    const sum = (since: number) => {
      const row = db
        .prepare('SELECT COALESCE(SUM(fen), 0) AS fen, COALESCE(SUM(points), 0) AS points, COUNT(*) AS calls, COALESCE(SUM(cached), 0) AS cached FROM justone_calls WHERE user_id = ? AND created_at >= ? AND code = 0')
        .get(userId, since) as Row
      return { fen: Number(row.fen), points: Number(row.points), calls: Number(row.calls), cached: Number(row.cached) }
    }
    return { today: sum(chinaDayStart(now())), month: sum(chinaMonthStart(now())) }
  }

  function adminStats(daysInput: unknown): JustoneAdminStats {
    const days = Math.min(365, Math.max(1, Math.floor(Number(daysInput) || 30)))
    const since = chinaDayStart(now()) - (days - 1) * DAY
    const labels = new Map(readSettings().endpoints.map((item) => [item.path, item.label]))
    const total = db
      .prepare(
        `SELECT COALESCE(SUM(fen), 0) AS fen, COALESCE(SUM(points), 0) AS points, COUNT(*) AS calls,
                COALESCE(SUM(cached), 0) AS cached, COALESCE(SUM(CASE WHEN code != 0 THEN 1 ELSE 0 END), 0) AS failed,
                COALESCE(SUM(CASE WHEN cached = 1 THEN list_fen ELSE 0 END), 0) AS saved
         FROM justone_calls WHERE created_at >= ?`,
      )
      .get(since) as Row
    const byDay = (db.prepare('SELECT created_at, fen, cached FROM justone_calls WHERE created_at >= ? AND code = 0').all(since) as Row[]).reduce((map, row) => {
      const day = chinaDay(Number(row.created_at))
      const entry = map.get(day) || { day, fen: 0, calls: 0, cached: 0 }
      entry.fen += Number(row.fen)
      entry.calls += 1
      entry.cached += Number(row.cached)
      map.set(day, entry)
      return map
    }, new Map<string, { day: string; fen: number; calls: number; cached: number }>())
    const byEndpoint = (
      db
        .prepare(
          `SELECT path, COALESCE(SUM(fen), 0) AS fen, COUNT(*) AS calls, COALESCE(SUM(cached), 0) AS cached, COALESCE(SUM(CASE WHEN code != 0 THEN 1 ELSE 0 END), 0) AS failed
           FROM justone_calls WHERE created_at >= ? GROUP BY path ORDER BY fen DESC`,
        )
        .all(since) as Row[]
    ).map((row) => ({ path: String(row.path), label: labels.get(String(row.path)) || String(row.path), fen: Number(row.fen), calls: Number(row.calls), cached: Number(row.cached), failed: Number(row.failed) }))
    const byUser = (
      db
        .prepare(
          `SELECT c.user_id, u.account, COALESCE(SUM(c.fen), 0) AS fen, COALESCE(SUM(c.points), 0) AS points, COUNT(*) AS calls
           FROM justone_calls c LEFT JOIN users u ON u.id = c.user_id WHERE c.created_at >= ? AND c.code = 0 GROUP BY c.user_id ORDER BY fen DESC LIMIT 50`,
        )
        .all(since) as Row[]
    ).map((row) => ({ userId: String(row.user_id), account: String(row.account ?? ''), fen: Number(row.fen), points: Number(row.points), calls: Number(row.calls) }))
    const recent = (
      db
        .prepare('SELECT c.*, u.account FROM justone_calls c LEFT JOIN users u ON u.id = c.user_id ORDER BY c.created_at DESC LIMIT 100')
        .all() as Row[]
    ).map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      account: String(row.account ?? ''),
      path: String(row.path),
      fen: Number(row.fen),
      points: Number(row.points),
      cached: Number(row.cached) === 1,
      code: Number(row.code),
      message: String(row.message ?? ''),
      feature: String(row.feature ?? ''),
      createdAt: Number(row.created_at),
    }))
    return {
      days,
      total: { fen: Number(total.fen), points: Number(total.points), calls: Number(total.calls), cached: Number(total.cached), failed: Number(total.failed), savedFen: Number(total.saved) },
      byDay: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
      byEndpoint,
      byUser,
      recent,
    }
  }

  /** 清掉过期缓存 */
  function sweep() {
    db.prepare('DELETE FROM justone_cache WHERE expires_at <= ?').run(now())
  }

  return { readSettings, saveSettings, adminSettings, prices, call, usage, adminStats, sweep }
}

export type JustoneService = ReturnType<typeof createJustoneService>
