/** 对账：用软件已经存着的密钥（或云端代理）只读拉平台自己的用量记录，把估算换成真实扣费，漏记的补进来 */
import { AI_PROXY_PATH } from '../../../shared/cloud/managedSettings'
import { spendItems, type SpendItem } from '../../../shared/spendLedger'
import { bare, parsePlatformLogs, reconcile, type PlatformLog } from '../../../shared/spendRecords'
import { readSpendReals, readSpendRows, saveSpendReals } from './spendLog'
import { spendPrices } from './spendPrices'
import { automationAllowed } from '../../lib/teamGate'

/** 同一套系统的两家；GRS.AI 只有查余额的接口，没有扣费记录 */
const PLATFORMS = ['xibapi', 'gaorui'] as const
type Platform = (typeof PLATFORMS)[number]
export type RecordSource = { platform: Platform; baseUrl: string; apiKey: string }
const MAX_BYTES = 30_000_000

/** 客户走云端扣点数，平台账号是店主的：不去读 */
async function sources(): Promise<RecordSource[]> {
  const [{ cloneRepo }, { getCloudLicenseStatus }] = await Promise.all([import('./repo'), import('../../lib/cloudLicense')])
  const credentials = await cloneRepo.getCredentials()
  const owner = getCloudLicenseStatus().role === 'super_admin'
  return PLATFORMS.flatMap((platform) => {
    const hub = platform === 'xibapi' ? credentials.xibapiHub : credentials.gaoruiHub
    const baseUrl = String(hub?.baseUrl || '').trim().replace(/\/+$/, '').replace(/\/v1$/, '')
    const apiKey = String(hub?.apiKey || '').trim()
    if (!/^https?:\/\//.test(baseUrl) || !apiKey || (baseUrl.includes(AI_PROXY_PATH) && !owner)) return []
    return [{ platform, baseUrl, apiKey }]
  })
}

/** 密钥只放请求头，不进网址；出错只留状态码 */
export async function fetchPlatformLogs(source: RecordSource): Promise<PlatformLog[]> {
  const res = await fetch(`${source.baseUrl}/api/log/token`, {
    headers: { Accept: 'application/json', Authorization: /^bearer\s/i.test(source.apiKey) ? source.apiKey : `Bearer ${source.apiKey}` },
    redirect: 'error', signal: AbortSignal.timeout(45_000),
  }).catch(() => { throw new Error('没连上') })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const text = await res.text()
  if (text.length > MAX_BYTES) throw new Error('记录太大')
  let json: unknown
  try { json = JSON.parse(text) } catch { throw new Error('不是用量记录') }
  const logs = parsePlatformLogs(json)
  if (!logs) throw new Error('不是用量记录')
  return logs
}

/** 任务号 → 片子：爆款复刻、剧情创意记在每条视频上，图生视频写在任务日志里 */
export async function clipTasks(): Promise<Map<string, string>> {
  const [{ viralJobStore }, { livePhotoRepo }] = await Promise.all([import('../viral-shoot/jobStore'), import('../live-photo/repo')])
  const [jobs, items, stories] = await Promise.all([viralJobStore.read(), livePhotoRepo.list(), import('../story-video/service').then(({ storyVideoService }) => storyVideoService.list()).catch(() => [])])
  const out = new Map<string, string>()
  for (const job of jobs.values()) for (const take of Object.values(job.takes || {}).flat()) if (take.taskId) out.set(bare(take.taskId), `viral:${job.id}`)
  for (const job of stories) for (const take of Object.values(job.takes || {}).flat()) if (take.taskId) out.set(bare(take.taskId), `story:${job.id}`)
  for (const item of items) for (const log of item.logs || []) for (const [, id] of String(log.message || '').matchAll(/video task \w+: .*?taskId=([\w:-]+)/g)) out.set(bare(id!), `livephoto:${item.id}`)
  return out
}

/** 补进来的只知道任务号：认得出是哪条片的记上去。认过一次认不出的，开着软件时不再认 */
const looked = new Set<string>()
async function claimClips(tasks: () => Promise<Map<string, string>>) {
  const [rows, { reals, added }] = await Promise.all([readSpendRows(), readSpendReals()])
  const lost = spendItems([...rows, ...added], { reals }).filter((item): item is SpendItem & { yuan: number; taskId: string } => Boolean(item.imported && !item.job && item.taskId && item.yuan !== undefined && !item.taskId.startsWith('log-') && !looked.has(item.key)))
  if (!lost.length) return
  const byTask = await tasks()
  for (const item of lost) looked.add(item.key)
  await saveSpendReals(lost.flatMap(({ key, taskId, yuan, base, refund }) => {
    const job = byTask.get(bare(taskId))
    return job ? [{ key, yuan, ...(base === undefined ? {} : { base }), ...(refund ? { refund } : {}), job }] : []
  }), [])
}

let running: Promise<boolean> | null = null
/** 对一次账；读不到就安静留着估算，返回 false */
export function checkSpend(input: { now?: number; sources?: RecordSource[]; minGapMs?: number; tasks?: () => Promise<Map<string, string>> } = {}): Promise<boolean> {
  running ||= (async () => {
    const now = input.now ?? Date.now()
    const last = await spendPrices.checked()
    if (input.minGapMs && last && now - last.at < input.minGapMs) return last.ok
    let ok = false
    for (const source of input.sources ?? (await sources())) {
      try {
        const logs = await fetchPlatformLogs(source)
        const [rows, { reals, added }] = await Promise.all([readSpendRows(), readSpendReals()])
        const found = reconcile(source.platform, spendItems([...rows, ...added], { reals }), logs, reals, now)
        await saveSpendReals(found.reals, found.added)
        if (found.rate !== undefined) await spendPrices.setRate(source.platform, found.rate)
        ok = true
      } catch (error) {
        console.warn(`[spend] ${source.platform} 的用量记录没读到，先按估算`, (error as Error)?.message)
      }
    }
    await claimClips(input.tasks ?? clipTasks).catch((error) => console.warn('[spend] 补进来的花费没认出是哪条片', (error as Error)?.message))
    await spendPrices.markChecked(ok, now)
    return ok
  })().finally(() => { running = null })
  return running
}

/** 开着软件时每半小时对一次，每天更新一次价目 */
export function startSpendChecks() {
  const tick = () => {
    if (!automationAllowed()) return
    void spendPrices.refresh().catch(() => undefined)
    void checkSpend({ minGapMs: 25 * 60_000 }).catch(() => undefined)
  }
  setTimeout(tick, 60_000).unref()
  setInterval(tick, 30 * 60_000).unref()
}
