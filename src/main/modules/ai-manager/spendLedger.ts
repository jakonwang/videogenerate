/** 花费账本：读账 + 片子的名字、封面、做没做成 → 给界面和导出用。只读账本，补算和对账另写文件 */
import { stat } from 'node:fs/promises'
import { buildLedger, clipState, fillable, spendItems, type SpendClipMeta, type SpendItem, type SpendLedger } from '../../../shared/spendLedger'
import { readSpendFills, readSpendReals, readSpendRows, saveSpendFills } from '../clone/spendLog'
import { spendPrices } from '../clone/spendPrices'
import { checkSpend } from '../clone/spendRecords'
import { creditsToday, spendHidden } from './spend'

/** 账本里的每一笔，和现在的价目 */
export async function loadSpendItems(): Promise<SpendItem[]> {
  const [rows, fills, { reals, added }, book] = await Promise.all([readSpendRows(), readSpendFills(), readSpendReals(), spendPrices.book()])
  return spendItems([...rows, ...added], { fills, reals, rates: book.rates })
}

async function fill(items: SpendItem[]) {
  const fills = fillable(items, await spendPrices.book())
  await saveSpendFills(fills)
  return fills.length
}

/** 成片文件写好的时间就是做好的时间；文件没了用审核的时间。任务自己的更新时间不能用：软件重开会把旧任务都碰一下 */
async function madeAt(path?: string, decidedAt?: number) {
  const file = path ? await stat(path).catch(() => null) : null
  return file ? file.mtimeMs : decidedAt
}

/** 片子叫什么、封面、做成没有、什么时候做好的 */
async function readMetas(): Promise<Map<string, SpendClipMeta>> {
  const [{ contentIndex }, { readViralOutcomes }, { viralShootService }, { reviewInbox }, { creatokPublisherRepo }, stories] = await Promise.all([
    import('../content-hub/contentIndex'), import('../content-hub/viralOutcomes'), import('../viral-shoot/service'), import('../content-hub/reviewInbox'), import('../tiktok-publisher/repo'),
    import('../story-video/service').then(({ storyVideoService }) => storyVideoService.list()).catch(() => []),
  ])
  const stopped = new Set(stories.flatMap((job) => (job.status === 'stopped' ? [`story:${job.id}`] : [])))
  const [items, outcomes, jobs, records, posts] = await Promise.all([contentIndex.listAll(), readViralOutcomes(), viralShootService.list(), reviewInbox.records(), creatokPublisherRepo.list()])
  const reviews = new Map(records.map((record) => [record.ref as string, record.decision]))
  const posted = new Set(posts.filter((post) => !post.noCart && ['uploading', 'queued', 'scheduled', 'publishing', 'published'].includes(post.state)).flatMap((post) => [post.sourceRef, post.sourceVideoPath]))
  const decided = new Map(records.map((record) => [record.ref as string, record.decidedAt]))
  const viral = new Map(jobs.map((job) => [`viral:${job.id}`, job]))
  const metas = new Map<string, SpendClipMeta>()
  for (const item of items) {
    const line = item.ref.split(':')[0]!
    if (!['viral', 'clone', 'livephoto', 'story'].includes(line)) continue
    const job = viral.get(item.ref)
    let state: SpendClipMeta['state']
    if (job) {
      state = clipState(job.status === 'done' || job.status === 'review' ? 'made' : job.status === 'failed' || job.status === 'stopped' ? 'bad' : 'running', reviews.get(item.ref) === 'daily' && !['scheduled', 'published'].includes(outcomes[job.id] || '') ? 'daily' : outcomes[job.id])
    } else {
      const decision = reviews.get(item.ref)
      const made = item.status === 'ready'
      state = clipState(made ? 'made' : item.status === 'failed' || stopped.has(item.ref) ? 'bad' : 'running', !made ? undefined : posted.has(item.ref) || (item.mediaPath && posted.has(item.mediaPath)) ? 'published' : decision === 'redo' || decision === 'discarded' ? 'rejected' : decision)
    }
    const doneAt = state === 'good' ? await madeAt(item.mediaPath, decided.get(item.ref)) : undefined
    metas.set(item.ref, { name: item.productName || item.title, ...(item.productName && !job && item.title !== item.productName ? { title: item.title } : {}), ...(item.previewPath ? { cover: item.previewPath } : {}), state, ...(doneAt ? { doneAt } : {}) })
  }
  return metas
}

async function readCap(now: number): Promise<SpendLedger['cap']> {
  const { aiManager } = await import('./service')
  const max = (await aiManager.settings()).production?.maxCredits || 0
  return max > 0 ? { used: Math.round(await creditsToday(now)), max } : undefined
}

/** 界面用；客户走云端扣点数，返回 null 不显示 */
export async function spendLedger(now = Date.now()): Promise<SpendLedger | null> {
  if (await spendHidden()) return null
  let items = await loadSpendItems()
  // 价目功能上线以前的老账：自动补算一次，标着「估算」
  if (await spendPrices.needsFirstFill()) {
    await fill(items)
    await spendPrices.markFilled(now)
    items = await loadSpendItems()
  }
  void checkSpend({ minGapMs: 10 * 60_000 }).catch(() => undefined)
  const [metas, book, cap, checked] = await Promise.all([
    // 片子资料读不出来，钱照样要看得到
    readMetas().catch((error) => { console.warn('[spend] 片子资料没读到', error); return new Map<string, SpendClipMeta>() }),
    spendPrices.book(), readCap(now).catch(() => undefined), spendPrices.checked(),
  ])
  return buildLedger(items, { now, metas, book, cap, checked })
}

/** 没价的按现在的价目补算，标「估算」；返回补了几笔 */
export async function fillSpend() {
  return await fill(await loadSpendItems())
}

/** 每条片花了多少元：爆款复刻页用。只给片子编号和合计 */
export async function clipSpend(): Promise<Record<string, { yuan: number; unpriced: number; est: boolean }> | null> {
  if (await spendHidden()) return null
  const out: Record<string, { yuan: number; unpriced: number; est: boolean }> = {}
  for (const item of await loadSpendItems()) {
    if (!item.job || item.own) continue
    const sum = (out[item.job] ||= { yuan: 0, unpriced: 0, est: false })
    if (item.yuan === undefined) sum.unpriced += 1
    else sum.yuan += item.yuan
    if (item.est) sum.est = true
  }
  return out
}

export async function spendSheet(lang: string, now = Date.now()) {
  const ledger = await spendLedger(now)
  if (!ledger) throw new Error('这个账号没有花费账本')
  const { writeSpendSheet } = await import('./spendSheet')
  return writeSpendSheet(ledger, await loadSpendItems(), lang === 'en' || lang === 'vi' ? lang : 'zh')
}
