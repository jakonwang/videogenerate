import { createHash } from 'node:crypto'
import { gmvMaxRepo } from './sqlite'
import { buildGmvMaxRealtimeWindowSummary } from './realtimeWindow'
import type { GmvMaxRealtimeSample, GmvMaxAccountBinding, GmvMaxCampaign, GmvMaxSessionSnapshot, GmvMaxConnection } from './types'
import { resolveGmvMaxCreativeTarget } from './creativeContract'
import { gmvMaxMcpClient } from './mcpClient'

export const REALTIME_RAW_RETENTION_MS = 14 * 24 * 60 * 60_000

export function hash(...parts: unknown[]) {
  return createHash('sha256').update(parts.map((item) => String(item ?? '')).join(':')).digest('hex').slice(0, 32)
}

export function compactExpiredRealtimeSamples(now = Date.now()) {
  const cutoff = now - REALTIME_RAW_RETENTION_MS
  const expired = gmvMaxRepo.listRealtimeSamples().filter((sample) => sample.syncedAt < cutoff)
  const groups = new Map<string, typeof expired>()
  for (const sample of expired) {
    if (!sample.campaignId || !sample.localDate || !sample.windowKey || sample.windowIndex === undefined) continue
    const key = `${sample.campaignId}:${sample.localDate}:${sample.windowKey}`
    const current = groups.get(key) || []
    current.push(sample)
    groups.set(key, current)
  }
  let summariesSaved = 0
  for (const samples of groups.values()) {
    const summary = buildGmvMaxRealtimeWindowSummary(samples)
    if (!summary) continue
    gmvMaxRepo.saveRealtimeWindowSummary({
      ...summary,
      id: hash('realtime-window', summary.campaignId, summary.localDate, summary.windowKey),
      createdAt: now,
    })
    summariesSaved += 1
  }
  const samplesRemoved = gmvMaxRepo.removeRealtimeSamplesBefore(cutoff)
  return { cutoff, samplesRemoved, summariesSaved }
}

export function realtimeHistoricalSummaries(campaignId: string, localDate: string, preloaded?: GmvMaxRealtimeSample[]) {
  const samples = (preloaded || gmvMaxRepo.listRealtimeSamples(campaignId)).filter((sample) => sample.localDate && sample.windowKey && sample.windowIndex !== undefined && sample.localDate !== localDate)
  const groups = new Map<string, typeof samples>()
  for (const sample of samples) {
    const key = `${sample.localDate}:${sample.windowKey}`
    const group = groups.get(key) || []
    group.push(sample)
    groups.set(key, group)
  }
  const summaries = [...groups.values()].map((group) => buildGmvMaxRealtimeWindowSummary(group)).filter((item): item is NonNullable<typeof item> => Boolean(item))
  return summaries.map((item) => ({ ...item, id: hash('realtime-window-memory', item.campaignId, item.localDate, item.windowKey), createdAt: Date.now() }))
}

export function repeatedPage(rows: any[], fingerprints: Set<string>) {
  const fingerprint = hash(rows.length, JSON.stringify(rows[0] || null), JSON.stringify(rows.at(-1) || null))
  if (fingerprints.has(fingerprint)) return true
  fingerprints.add(fingerprint)
  return false
}

export function unwrap(input: any): any {
  let current = input
  for (let index = 0; index < 4; index += 1) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return current
    if ('data' in current && Object.keys(current).length <= 5) current = current.data
    else break
  }
  return current
}

export function findArray(input: any, keys: string[]): any[] {
  const value = unwrap(input)
  if (Array.isArray(value)) return value
  for (const key of keys) {
    if (Array.isArray(value?.[key])) return value[key]
    if (Array.isArray(value?.data?.[key])) return value.data[key]
  }
  return []
}

export function findEntityArray(input: unknown, entityKeys: string[], depth = 0): any[] {
  if (depth > 6 || input === null || input === undefined) return []
  if (Array.isArray(input)) {
    if (input.some((item) => item && typeof item === 'object' && entityKeys.some((key) => key in item))) return input
    for (const item of input) {
      const found = findEntityArray(item, entityKeys, depth + 1)
      if (found.length) return found
    }
    return []
  }
  if (typeof input !== 'object') return []
  for (const value of Object.values(input as Record<string, unknown>)) {
    const found = findEntityArray(value, entityKeys, depth + 1)
    if (found.length) return found
  }
  return []
}

export function text(value: unknown, fallback = '') {
  const normalized = String(value ?? '').trim()
  return normalized || fallback
}

export function numberText(value: unknown, fallback = '0') {
  const normalized = text(value, fallback)
  return /^-?\d+(?:\.\d+)?$/.test(normalized) ? normalized : fallback
}

export function productImageUrl(row: any) {
  const direct = text(row?.main_image_url || row?.product_image_url || row?.image_url || row?.cover_url || row?.thumbnail_url)
  if (direct) return direct
  const image = Array.isArray(row?.images) ? row.images[0] : row?.image || row?.main_image
  return text(typeof image === 'string' ? image : image?.url || image?.image_url || image?.uri)
}

export function productCategoryName(row: any) {
  return text(row?.category_name || row?.product_category_name || row?.category?.name || row?.category?.category_name)
}

export function productInventory(row: any) {
  return numberText(row?.available_stock ?? row?.stock_count ?? row?.inventory ?? row?.stock, '')
}

export function productSkuCount(row: any) {
  const value = Number(row?.sku_count ?? row?.variation_count ?? (Array.isArray(row?.skus) ? row.skus.length : 0))
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : undefined
}

export function isoDate(timestamp: number) {
  return new Date(timestamp).toISOString().slice(0, 10)
}

export function zonedDateParts(timezone = 'UTC', now = Date.now()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(now))
    const value = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    return {
      date: `${value.year}-${value.month}-${value.day}`,
      hour: Number(value.hour || 0),
      minute: Number(value.minute || 0),
    }
  } catch {
    return zonedDateParts('UTC', now)
  }
}

export function completedReportRange(timezone = 'UTC', days = 7, now = Date.now()) {
  const local = zonedDateParts(timezone, now)
  const end = new Date(`${local.date}T00:00:00.000Z`)
  end.setUTCDate(end.getUTCDate() - 1)
  const start = new Date(end)
  start.setUTCDate(start.getUTCDate() - Math.max(0, days - 1))
  return { startDate: isoDate(start.getTime()), endDate: isoDate(end.getTime()) }
}

export function completedReportRangeForBindings(bindings: GmvMaxAccountBinding[], days: number, now = Date.now()) {
  const ranges = bindings.map((binding) => completedReportRange(binding.timezone, days, now))
  if (!ranges.length) return completedReportRange('UTC', days, now)
  return {
    startDate: ranges.reduce((earliest, range) => range.startDate < earliest ? range.startDate : earliest, ranges[0].startDate),
    endDate: ranges.reduce((latest, range) => range.endDate > latest ? range.endDate : latest, ranges[0].endDate),
  }
}

export function summarizeResponse(value: Record<string, any>) {
  const unwrapped = unwrap(value)
  return {
    requestId: text(value?.request_id || value?.requestId || unwrapped?.request_id || unwrapped?.requestId) || undefined,
    code: value?.code ?? unwrapped?.code,
    message: text(value?.message || unwrapped?.message) || undefined,
    itemCount: findArray(unwrapped, ['list', 'campaigns', 'advertisers', 'stores']).length,
  }
}

export function findDeepField(value: unknown, keys: Set<string>, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return undefined
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findDeepField(item, keys, depth + 1)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (typeof value !== 'object') return undefined
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (keys.has(key.toLowerCase())) return item
  }
  for (const item of Object.values(value as Record<string, unknown>)) {
    const found = findDeepField(item, keys, depth + 1)
    if (found !== undefined) return found
  }
  return undefined
}

export function remoteCampaignBudget(value: Record<string, unknown>) {
  const budget = findDeepField(value, new Set(['budget', 'daily_budget']))
  const normalized = numberText(budget, '')
  if (!normalized) throw new Error('TikTok campaign detail did not include a verifiable budget.')
  return normalized
}

export function creativeTargetsForAction(campaign: GmvMaxCampaign, actionPayload: Record<string, unknown> | undefined) {
  const operation = text(actionPayload?.operation).toUpperCase()
  const metrics = gmvMaxRepo.listCreativeMetrics().filter((item) => item.campaignId === campaign.id)
  const assets = gmvMaxRepo.listCreativeAssets().filter((item) => item.campaignId === campaign.id || (!item.campaignId && item.storeId === campaign.storeId))
  const resolve = (creativeId: string, action: 'ADD' | 'REMOVE') => resolveGmvMaxCreativeTarget({
    campaign,
    creativeId,
    operation: action,
    metrics,
    assets,
    explicitSpuIds: Array.isArray(actionPayload?.spuIds) ? actionPayload.spuIds.map((value) => text(value)).filter(Boolean) : undefined,
  })
  if (operation === 'ROTATE') {
    return [
      resolve(text(actionPayload?.addCreativeId), 'ADD'),
      resolve(text(actionPayload?.removeCreativeId), 'REMOVE'),
    ]
  }
  if (operation !== 'ADD' && operation !== 'REMOVE') throw new Error(`Unsupported TikTok creative operation: ${operation || 'missing'}`)
  // Manual pushes from the creatives page carry several videos of one campaign in a single action.
  const creativeIds = Array.isArray(actionPayload?.creativeIds)
    ? [...new Set(actionPayload.creativeIds.map((value) => text(value)).filter(Boolean))]
    : []
  if (creativeIds.length) return creativeIds.map((creativeId) => resolve(creativeId, operation))
  return [resolve(text(actionPayload?.creativeId), operation)]
}

export function sessionSnapshotsFromRows(campaignId: string, rows: any[], syncedAt: number): GmvMaxSessionSnapshot[] {
  const snapshots: GmvMaxSessionSnapshot[] = []
  for (const row of rows) {
    const sessionId = text(row.session_id || row.id)
    if (!sessionId) continue
    snapshots.push({
      id: hash(campaignId, sessionId),
      campaignId,
      sessionId,
      status: text(row.status, 'UNKNOWN'),
      budget: numberText(row.budget || row.session?.budget),
      startTime: text(row.start_time || row.session?.schedule_start_time) || undefined,
      endTime: text(row.end_time || row.session?.schedule_end_time) || undefined,
      raw: row,
      syncedAt,
    })
  }
  return snapshots
}

export function matchingSessionId(rows: any[], actionPayload: Record<string, unknown> | undefined) {
  const explicit = text(actionPayload?.sessionId || actionPayload?.session_id)
  if (explicit) return explicit
  const expectedItemId = text(actionPayload?.itemId || actionPayload?.item_id || actionPayload?.creativeId)
  const expectedBudget = numberText(actionPayload?.budget, '')
  const matching = rows.find((row) => {
    const itemId = text(findDeepField(row, new Set(['item_id'])))
    const budget = numberText(findDeepField(row, new Set(['budget'])), '')
    return (!expectedItemId || itemId === expectedItemId) && (!expectedBudget || Number(budget) === Number(expectedBudget))
  })
  return text(matching?.session_id || matching?.id)
}

export function connectionById(id: string) {
  return gmvMaxRepo.listConnections().find((item) => item.id === id) || null
}

export function activeConnection() {
  return gmvMaxRepo.listConnections().find((item) => item.state === 'connected') || gmvMaxRepo.listConnections()[0] || null
}

/** TikTok rejected the stored token and it could not be refreshed: the user has to authorize again. */
export function isGmvMaxAuthExpired(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || '')
  return /authorization is required|UnauthorizedError|invalid_grant|invalid_token/i.test(message)
}

/** Records a failed TikTok call on the connection; an expired authorization moves it to the "expired" state. */
export async function recordConnectionFailure(id: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return await saveConnectionState(id, isGmvMaxAuthExpired(error) ? { state: 'expired', lastError: message } : { lastError: message })
}

export async function saveConnectionState(id: string, patch: Partial<GmvMaxConnection>) {
  const current = connectionById(id)
  if (!current) throw new Error('GMV MAX connection does not exist.')
  return gmvMaxRepo.saveConnection({ ...current, ...patch, updatedAt: Date.now() })
}

export async function refreshConnectionDiscovery(connection: GmvMaxConnection) {
  const runtime = await gmvMaxMcpClient.connect(connection.id, false)
  return await saveConnectionState(connection.id, {
    state: 'connected',
    expiresAt: runtime.provider.tokenExpiresAt(),
    missingTools: runtime.missingTools,
    capabilities: runtime.capabilities,
    lastError: runtime.capabilities.core_read ? undefined : `Missing core tools: ${runtime.missingTools.join(', ')}`,
  })
}
