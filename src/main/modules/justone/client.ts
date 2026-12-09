import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'
import {
  JUSTONE_DEFAULT_BASE_URL,
  JUSTONE_DEFAULT_ENDPOINTS,
  JUSTONE_ERROR_TEXT,
  justonePoints,
  type JustoneCallInput,
  type JustoneCallResult,
  type JustonePricesResponse,
  type JustoneUsageSummary,
} from '../../../shared/justone'

/**
 * 电商数据接口（JustOneAPI）的统一入口。
 *
 * - 登录了 Klipmill 账号：走云端（令牌在服务器、云端记账、共享缓存、按次扣点）。
 * - 没登录但设置了环境变量 KLIPMILL_JUSTONE_TOKEN：本机直接调（开发 / 测试用，不扣点）。
 * - 不管走哪条，本机都记一份账（dataDir/justone/ledger.json），界面上显示「今天 / 本月花了多少」。
 */

export type JustoneProvider = {
  available: () => boolean
  call: (input: JustoneCallInput) => Promise<JustoneCallResult>
  prices: () => Promise<JustonePricesResponse>
  usage: () => Promise<JustoneUsageSummary>
}

let provider: JustoneProvider | null = null
export function setJustoneProvider(next: JustoneProvider | null) {
  provider = next
}

type LedgerEntry = { at: number; path: string; fen: number; points: number; cached: boolean; feature: string }
const ledgerFile = () => join(getAppPaths().dataDir, 'justone', 'ledger.json')
let ledger: LedgerEntry[] | null = null
let ledgerWrite: Promise<void> = Promise.resolve()

async function loadLedger() {
  ledger ??= await readJsonFile<LedgerEntry[]>(ledgerFile(), [])
  return ledger
}

async function record(entry: LedgerEntry) {
  const list = await loadLedger()
  list.push(entry)
  if (list.length > 20_000) list.splice(0, list.length - 20_000)
  ledgerWrite = ledgerWrite.then(() => writeJsonFile(ledgerFile(), list)).catch(() => undefined)
}

const localToken = () => String(process.env.KLIPMILL_JUSTONE_TOKEN || '').trim()
const localBase = () => String(process.env.KLIPMILL_JUSTONE_API || JUSTONE_DEFAULT_BASE_URL).replace(/\/+$/, '')

async function callLocal(input: JustoneCallInput): Promise<JustoneCallResult> {
  const endpoint = JUSTONE_DEFAULT_ENDPOINTS.find((item) => item.path === input.path)
  if (!endpoint) throw new Error(`没有开放这个数据接口：${input.path}`)
  const url = new URL(`${localBase()}${input.path}`)
  for (const [key, value] of Object.entries(input.params || {})) if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  url.searchParams.set('token', localToken())
  const res = await fetch(url, {
    method: endpoint.method,
    headers: endpoint.method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
    body: endpoint.method === 'POST' ? JSON.stringify(input.body || {}) : undefined,
    signal: AbortSignal.timeout(120_000),
  })
  const json = (await res.json().catch(() => null)) as { code?: number; message?: string; data?: unknown } | null
  if (!json) throw new Error(`电商数据接口返回异常（HTTP ${res.status}）`)
  const code = Number(json.code)
  if (code !== 0) throw new Error(JUSTONE_ERROR_TEXT[code] || json.message || `错误码 ${code}`)
  return { data: json.data ?? null, cost: { fen: endpoint.fen, points: 0, cached: false } }
}

export function justoneReady() {
  return Boolean(provider?.available() || localToken())
}

export async function justoneCall<T = any>(input: JustoneCallInput): Promise<JustoneCallResult<T>> {
  let result: JustoneCallResult
  if (provider?.available()) result = await provider.call(input)
  else if (localToken()) result = await callLocal(input)
  else throw new Error('读取电商平台数据要先登录 Klipmill 账号（按次扣点，相同内容 24 小时内重复读取免费）')
  await record({ at: Date.now(), path: input.path, fen: result.cost.fen, points: result.cost.points, cached: result.cost.cached, feature: String(input.feature || '') })
  return result as JustoneCallResult<T>
}

export async function justonePrices(): Promise<JustonePricesResponse> {
  if (provider?.available()) {
    try {
      return await provider.prices()
    } catch {
      /* 拿不到就用默认单价估算 */
    }
  }
  return {
    configured: Boolean(localToken()),
    pointsPerYuan: 0,
    prices: JUSTONE_DEFAULT_ENDPOINTS.map((item) => ({ path: item.path, label: item.label, fen: item.fen, points: justonePoints(item.fen, 0), cacheHours: item.cacheHours })),
  }
}

/** 本机账本：今天 / 本月（按本地时间） */
export async function justoneLocalUsage(): Promise<JustoneUsageSummary> {
  const list = await loadLedger()
  const now = new Date()
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
  const sum = (since: number) =>
    list
      .filter((entry) => entry.at >= since)
      .reduce((acc, entry) => ({ fen: acc.fen + entry.fen, points: acc.points + entry.points, calls: acc.calls + 1, cached: acc.cached + (entry.cached ? 1 : 0) }), { fen: 0, points: 0, calls: 0, cached: 0 })
  return { today: sum(dayStart), month: sum(monthStart) }
}

/** 账号的花费（云端，含其他设备）；没登录时返回 null */
export async function justoneAccountUsage(): Promise<JustoneUsageSummary | null> {
  if (!provider?.available()) return null
  try {
    return await provider.usage()
  } catch {
    return null
  }
}
