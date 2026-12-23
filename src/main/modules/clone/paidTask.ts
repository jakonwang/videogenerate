/**
 * 平台收下任务以后的事：钱可能已经花了。查不到进度、下不回来，都不能当成没提交去重新买一次。
 * 带 maybePaid 的错误：先用 taskId 回查，别自动重做。平台明说没做成的（会退点）不带。
 */
type PaidMark = { maybePaid?: boolean; taskId?: string }

/** 平台明确说没做成：可以重做 */
export const refusedByPlatform = (message: string) => Object.assign(new Error(message), { maybePaid: false })

export const isMaybePaid = (error: unknown) => (error as PaidMark | undefined)?.maybePaid === true

/** 平台亲口说没做成 */
export const isRefusal = (error: unknown) => (error as PaidMark | undefined)?.maybePaid === false

/** 错误只剩文字、要存进任务里的地方：带上这句，自动补图时认得出来，不去重新买 */
export const PAID_HINT = '（这张图可能已经扣过点了，不自动重做）'
export const VIDEO_PAID_HINT = '（这条视频可能已经扣过点了，不自动重做）'
export const hasPaidHint = (text: unknown) => String(text ?? '').includes('可能已经扣过点了，不自动重做')

/** 提交成功以后抛的错都过一遍这里 */
export function markPaid(error: unknown, taskId?: string): Error {
  const out = (error instanceof Error ? error : new Error(String(error ?? '未知错误'))) as Error & PaidMark
  if (out.maybePaid === undefined) out.maybePaid = true
  if (out.maybePaid && taskId) out.taskId ??= taskId
  return out
}

/** 换一句话再抛的时候，把「可能花过钱」一起带上 */
export function carryPaid<T extends Error>(next: T, from: unknown): T {
  const { maybePaid, taskId } = (from ?? {}) as PaidMark
  return maybePaid === undefined ? next : Object.assign(next, { maybePaid }, taskId ? { taskId } : {})
}

/** 查进度时平台明确不让查（密钥不对、编号不对）；断网、超时、5xx、限流都不算，接着查 */
const isHardQueryError = (error: unknown) => /(?:HTTP |^|: )4(?!08|25|29)\d\d\b/.test(String((error as Error)?.message ?? error ?? ''))

const BAD_KEY = '平台的密钥不对，查不到上次的任务。请到「设置 → 模型与 AI」检查密钥，改好再试'
/** 查进度时平台说密钥不对（401、403）：马上告诉用户，不空等，任务也留着 */
export const badKeyError = (taskId?: string) => markPaid(new Error(BAD_KEY), taskId)
export const isBadKey = (error: unknown) => {
  const text = String((error as Error)?.message ?? error ?? '')
  return text.includes(BAD_KEY) || /(?:HTTP |^|: )40[13]\b/.test(text)
}

/** 平台上的旧任务最多认这么久：再久还没结果就当没有了，允许重出 */
export const OPEN_TASK_MS = 24 * 3600_000

/** 只用在下载结果上：做是做好了，地址已经失效，再下多少次都没有 */
export const isLinkGone = (error: unknown) => /(?:HTTP |^|: )4(?:03|04|10)\b/.test(String((error as Error)?.message ?? error ?? ''))

/** 做好了但地址失效：旧任务不用再查。钱花过了，所以不自动重做，用户再点一次才重新出（不带任务号） */
export function linkGone(what: '图' | '视频'): Error {
  return Object.assign(new Error(`${what}做好了，但平台给的下载地址已经失效，再做一次会重新出`), { maybePaid: true, linkGone: true })
}
export const isLinkGoneError = (error: unknown) => (error as { linkGone?: boolean } | undefined)?.linkGone === true

/** 结果地址还能不能下：只取一个字节。断网、5xx 说不准，当还能下 */
export async function resultLinkDead(url: string | undefined): Promise<boolean> {
  if (!url) return false
  try {
    const res = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(20_000) })
    await res.body?.cancel().catch(() => undefined)
    return [403, 404, 410].includes(res.status)
  } catch {
    return false
  }
}

/** 查一次进度；网络抖一下返回 null，过一会儿再查同一个任务 */
export async function askOnce<T>(ask: () => Promise<T>): Promise<T | null> {
  try {
    return await ask()
  } catch (error) {
    if (isBadKey(error)) throw badKeyError()
    if (isHardQueryError(error)) throw error
    console.warn('[paid-task] 查进度没成，稍后再查', String((error as Error)?.message || error).slice(0, 200))
    return null
  }
}

/** 根本没连上平台：请求没交出去，重发不会多花钱 */
export function neverConnected(error: any): boolean {
  const cause = error?.cause ?? {}
  return cause.syscall === 'connect' || /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT|CERT_\w+/.test(`${cause.code ?? error?.code ?? ''} ${error?.message ?? ''}`)
}

/** 花钱的提交：只有没连上才重发；交到一半断了、超时了，平台可能已经收下 */
export async function submitPaid(send: () => Promise<Response>, retries = 0, waitMs = 1200): Promise<{ res: Response; text: string }> {
  for (let attempt = 0; ; attempt += 1) {
    let res: Response
    try {
      res = await send()
    } catch (error) {
      if (!neverConnected(error)) throw markPaid(error)
      if (attempt >= retries) throw error
      await new Promise((resolve) => setTimeout(resolve, waitMs * 2 ** attempt))
      continue
    }
    const text = await res.text().catch((error) => { throw markPaid(error) })
    return { res, text }
  }
}

/** 提交后平台回了错误码：网关没等到回音的（408、502、504、52x）说不准，别的是平台明说不行 */
export function submitFailure(message: string, status: number, text = ''): Error {
  const unsure = /^(408|502|504|52\d)$/.test(String(status)) && !/点数已退回/.test(text)
  return unsure ? markPaid(new Error(message)) : new Error(message)
}

/** 回了 200 却没有任务号：写明了原因的是没收下，什么都没说的说不准 */
export function submitWithoutId(message: string, json: any): Error {
  const code = json?.code ?? json?.data?.code
  const refused = json?.error || json?.data?.error || (code !== undefined && ![0, 200, '0', '200', 'success'].includes(code))
  return refused ? refusedByPlatform(message) : markPaid(new Error(message))
}
