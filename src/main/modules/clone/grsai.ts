import type { ModelCredentials } from './types'
import { askOnce, markPaid, neverConnected, refusedByPlatform, submitFailure, submitWithoutId } from './paidTask'
import { noteVideoSpend } from './spendLog'
import { withUsageCharge } from './usageMeter'

export type GrsAiResult = {
  outputUrl: string
  task: any
}

export type GrsAiTaskSnapshot = {
  taskId: string
  status: string
  outputUrl: string
  errorMessage?: string
  raw: any
}

export type GrsAiCredits = {
  available?: number
  raw: any
}

const DEFAULT_GRS_HOST = 'https://grsaiapi.com'
const GRS_CONNECT_TIMEOUT_MS = 30_000
const GRS_NETWORK_RETRY_LIMIT = 2
const GRS_NETWORK_RETRY_DELAY_MS = 1_500

async function grsFetchWithTimeout(input: RequestInfo | URL, init?: RequestInit, timeoutMs = GRS_CONNECT_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`request timeout after ${timeoutMs}ms`)), timeoutMs)
  try {
    return await fetch(input, {
      ...(init || {}),
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
  }
}

export function grsHost(credentials: ModelCredentials) {
  return String(credentials.grsaiHost || DEFAULT_GRS_HOST).replace(/\/+$/, '')
}

export function requireGrsKey(credentials: ModelCredentials) {
  const key = String(credentials.grsaiApiKey || '').trim()
  if (!key) throw new Error('未配置 GRS.AI API Key')
  return key
}

export function isPublicHttpUrl(v: string | undefined) {
  return /^https?:\/\//i.test(String(v || '').trim())
}

function grsHeaders(credentials: ModelCredentials, key: string) {
  return {
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  }
}

function formatGrsNetworkError(error: any, url: string) {
  const message = String(error?.message ?? error ?? '').trim()
  const causeCode = String(error?.cause?.code ?? '').trim()
  const host = (() => {
    try {
      return new URL(url).host
    } catch {
      return url
    }
  })()
  if (causeCode === 'UND_ERR_CONNECT_TIMEOUT') {
    return `GRS.AI 连接超时：无法连接到 ${host}，请检查网络、代理或供应商服务状态后重试`
  }
  if (causeCode === 'ECONNREFUSED') {
    return `GRS.AI 连接被拒绝：${host} 当前不可用，请检查 Host 配置或供应商服务状态`
  }
  if (causeCode === 'ENOTFOUND') {
    return `GRS.AI 域名解析失败：${host}，请检查 Host 配置是否正确`
  }
  if (message.toLowerCase().includes('fetch failed')) {
    return `GRS.AI 请求失败：${host} 无法访问，请检查网络、代理或供应商服务状态`
  }
  return message || `GRS.AI 请求失败：${host} 无法访问`
}

/** 连都没连上，平台肯定没收到 */

/** paid：这是要花钱的提交，说不准平台收没收到就不重发 */
async function postJson(url: string, key: string, body: any, credentials?: ModelCredentials, paid = false) {
  let res: Response | null = null
  let lastNetworkError: any = null
  for (let attempt = 0; attempt <= GRS_NETWORK_RETRY_LIMIT; attempt += 1) {
    try {
      res = await grsFetchWithTimeout(url, {
        method: 'POST',
        headers: credentials ? grsHeaders(credentials, key) : { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      break
    } catch (error: any) {
      lastNetworkError = error
      const unsure = paid && !neverConnected(error)
      if (unsure || attempt >= GRS_NETWORK_RETRY_LIMIT) {
        const failure = new Error(formatGrsNetworkError(error, url))
        throw unsure ? markPaid(failure) : failure
      }
      await new Promise((resolve) => setTimeout(resolve, GRS_NETWORK_RETRY_DELAY_MS * (attempt + 1)))
    }
  }
  if (!res) throw new Error(formatGrsNetworkError(lastNetworkError, url))
  const text = await res.text().catch(() => '')
  let json: any = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = { raw: text }
  }
  if (!res.ok) throw Object.assign(paid ? submitFailure(`${res.status} ${text || res.statusText}`, res.status, text) : new Error(`${res.status} ${text || res.statusText}`), { json })
  return json
}

export function pickTaskId(json: any) {
  return String(json?.id ?? json?.taskId ?? json?.task_id ?? json?.data?.id ?? json?.data?.taskId ?? json?.data?.task_id ?? '').trim()
}

export function pickStatus(json: any) {
  return String(json?.status ?? json?.data?.status ?? '').toLowerCase()
}

export function pickError(json: any) {
  const err = json?.error ?? json?.failure_reason ?? json?.data?.error ?? json?.data?.failure_reason
  if (typeof err === 'string') return err.trim()
  if (err && typeof err === 'object') return [err.code, err.message].filter(Boolean).map(String).join(': ')
  return String(json?.msg ?? json?.message ?? '').trim()
}

export function pickOutputUrl(json: any): string {
  const candidates = [
    json?.url,
    json?.output,
    json?.outputs,
    json?.result,
    json?.results,
    json?.data?.url,
    json?.data?.output,
    json?.data?.outputs,
    json?.data?.result,
    json?.data?.results,
  ]
  for (const v of candidates) {
    if (typeof v === 'string' && isPublicHttpUrl(v)) return v
    if (Array.isArray(v)) {
      const hit = v.find((x) => typeof x === 'string' && isPublicHttpUrl(x))
      if (hit) return String(hit)
      const nested = v.map((x) => pickOutputUrl(x)).find(Boolean)
      if (nested) return nested
    }
    if (v && typeof v === 'object') {
      const nested = pickOutputUrl(v)
      if (nested) return nested
    }
  }
  return ''
}

async function createGrsImageTaskUnmetered(input: {
  credentials: ModelCredentials
  prompt: string
  negativePrompt?: string
  urls: string[]
  /** 普通 gpt-image-2 / 2.6 还支持 3:4、2:3 等比例 */
  aspectRatio?: string
}) {
  const key = requireGrsKey(input.credentials)
  const host = grsHost(input.credentials)
  const quality = (() => {
    const value = String(input.credentials.openaiImageQuality || 'high').trim().toLowerCase()
    return value === 'low' || value === 'medium' || value === 'high' ? value : 'high'
  })()
  const body = {
    model: String(input.credentials.grsaiImageModel || '').trim() || 'gpt-image-2',
    prompt: input.prompt,
    negativePrompt: String(input.negativePrompt || '').trim() || undefined,
    quality,
    aspectRatio: input.aspectRatio || '9:16',
    urls: input.urls,
    webHook: '-1',
    shutProgress: false,
  }
  const json = await postJson(`${host}/v1/draw/completions`, key, body, input.credentials, true)
  const taskId = pickTaskId(json)
  const directUrl = pickOutputUrl(json)
  if (!taskId && !directUrl) throw submitWithoutId(`GRS.AI 图片任务缺少 id 或 url: ${JSON.stringify(json)}`, json)
  return { taskId, directUrl, model: body.model, raw: json }
}

async function createGrsVideoTaskUnmetered(input: {
  credentials: ModelCredentials
  model?: string
  prompt: string
  negativePrompt?: string
  firstFrameUrl: string
  lastFrameUrl?: string
  motionStrength?: number
}) {
  const key = requireGrsKey(input.credentials)
  const host = grsHost(input.credentials)
  const motionStrength = Math.max(1, Math.min(3, Math.round(Number(input.motionStrength ?? 2) || 2)))
  const body = {
    model: String(input.model || input.credentials.grsaiVideoModel || '').trim() || 'veo3.1-fast',
    prompt: input.prompt,
    firstFrameUrl: input.firstFrameUrl,
    lastFrameUrl: input.lastFrameUrl || '',
    urls: [],
    aspectRatio: '9:16',
    motion_strength: motionStrength,
    weight: motionStrength,
    webHook: '-1',
    shutProgress: false,
  }
  const json = await postJson(`${host}/v1/video/veo`, key, body, input.credentials, true)
  const taskId = pickTaskId(json)
  const directUrl = pickOutputUrl(json)
  if (!taskId && !directUrl) throw submitWithoutId(`GRS.AI 视频任务缺少 id 或 url: ${JSON.stringify(json)}`, json)
  noteVideoSpend({ platform: 'grsai', model: body.model, taskId, raw: json })
  return { taskId, directUrl, model: body.model, raw: json }
}

export async function waitGrsResult(credentials: ModelCredentials, taskId: string, timeoutMs = 10 * 60 * 1000): Promise<GrsAiResult> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const snapshot = await queryGrsTask(credentials, taskId).catch((error) => { throw markPaid(error, taskId) })
    const status = snapshot.status
    const outputUrl = snapshot.outputUrl
    if ((status === 'succeeded' || status === 'success' || status === 'completed' || status === 'done') && outputUrl) {
      return { outputUrl, task: snapshot.raw }
    }
    if (outputUrl && Number(snapshot.raw?.data?.progress ?? 0) >= 100) return { outputUrl, task: snapshot.raw }
    if (status === 'failed' || status === 'error' || status === 'cancelled' || status === 'canceled') {
      throw refusedByPlatform(snapshot.errorMessage || JSON.stringify(snapshot.raw))
    }
    await new Promise((r) => setTimeout(r, 3000))
  }
  throw markPaid(new Error('GRS.AI 任务超时'), taskId)
}

/** 查一次。断网、5xx 当成还在做（任务在平台上，下次再查）；只有平台明确回了 4xx 才抛错 */
export async function queryGrsTask(credentials: ModelCredentials, taskId: string): Promise<GrsAiTaskSnapshot> {
  const key = requireGrsKey(credentials)
  const host = grsHost(credentials)
  const json = await askOnce(() => postJson(`${host}/v1/draw/result`, key, { id: taskId }, credentials).catch((error) => {
    // 没做成时也可能用 4xx 带着状态回来
    if (/^(failed|error|cancell?ed)$/.test(pickStatus(error?.json))) return error.json
    throw error
  }))
  return {
    taskId: String(taskId || '').trim(),
    status: pickStatus(json),
    outputUrl: pickOutputUrl(json),
    errorMessage: pickError(json) || undefined,
    raw: json,
  }
}

export async function queryGrsCredits(credentials: ModelCredentials): Promise<GrsAiCredits> {
  const key = requireGrsKey(credentials)
  const host = grsHost(credentials)
  const json = await postJson(`${host}/client/grsai/getCredits`, key, {})
  const n = Number(json?.data?.credits ?? json?.credits ?? json?.data?.balance ?? json?.balance)
  return { available: Number.isFinite(n) ? n : undefined, raw: json }
}

/* ------------------------------------------------------------------ 点数计费：提交任务前冻结，提交失败退回 */

export async function createGrsImageTask(input: Parameters<typeof createGrsImageTaskUnmetered>[0]) {
  const model = String(input.credentials.grsaiImageModel || '').trim() || 'gpt-image-2'
  return await withUsageCharge({ capability: 'image', platform: 'grsai', model }, () => createGrsImageTaskUnmetered(input))
}

export async function createGrsVideoTask(input: Parameters<typeof createGrsVideoTaskUnmetered>[0]) {
  const model = String(input.model || input.credentials.grsaiVideoModel || '').trim() || 'veo3.1-fast'
  return await withUsageCharge({ capability: 'video', platform: 'grsai', model }, () => createGrsVideoTaskUnmetered(input))
}
