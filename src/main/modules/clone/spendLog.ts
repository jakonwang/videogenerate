import { AsyncLocalStorage } from 'node:async_hooks'
import { appendFile, mkdir, open, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { AiSpendEntry } from '../../../shared/aiSpend'
import type { SpendFill, SpendReal, SpendRow } from '../../../shared/spendLedger'
import { getAppPaths } from '../../lib/paths'
import { CREDITS_PER_YUAN } from '../../../shared/aiSpend'
import { isMaybePaid } from './paidTask'

/** GRS.AI 公开价目（2026-12-23）：出一张图多少积分。没把握的不写，只记次数 */
const GRSAI_IMAGE_PRICE: Record<string, number> = {
  'gpt-image-2': 600, 'gpt-image-2.5': 600, 'gpt-image-2.6': 600,
  'nano-banana-2': 1200, 'nano-banana-2.1': 1200, 'nano-banana-3': 1400, 'nano-banana-pro': 1800,
}

const spendDir = () => join(getAppPaths().dataDir, 'diagnostics')
const FILE = /^chat-spend-\d{4}-\d{2}\.jsonl$/
const fileOf = (at: number) => `chat-spend-${new Date(at).toISOString().slice(0, 7)}.jsonl`

/** 这笔钱是哪个任务、哪个商品花的。在任务开跑的地方包一层，里面出图、看图、做视频都自动带上 */
type SpendOwner = { /** 和审核、发布用的编号一样，如 viral:xxx */ job?: string; /** 商品库里的编号 */ product?: string; /** 从哪个功能花的，见 shared/spendLedger.ts */ feature?: string }
const owner = new AsyncLocalStorage<SpendOwner>()
export const withSpendOwner = <T>(of: SpendOwner, run: () => T): T => owner.run(of, run)

/** 一笔一笔排队写：两行不会搅在一起 */
let writing: Promise<unknown> = Promise.resolve()
/** 上次断电可能只写了半行：第一次写之前看一眼，半行后面先换行，坏的只有那一行 */
const checked = new Set<string>()
async function halfLine(path: string) {
  if (checked.has(path)) return false
  checked.add(path)
  const file = await open(path, 'r').catch(() => null)
  if (!file) return false
  try {
    const { size } = await file.stat()
    if (!size) return false
    const last = Buffer.alloc(1)
    await file.read(last, 0, 1, size - 1)
    return last[0] !== 10
  } finally {
    await file.close()
  }
}
function write(name: string, lines: object[] | (() => Promise<object[]>)) {
  const once = async () => {
    const dir = spendDir()
    await mkdir(dir, { recursive: true })
    const path = join(dir, name)
    const rows = Array.isArray(lines) ? lines : await lines()
    try {
      await appendFile(path, `${(await halfLine(path)) ? '\n' : ''}${rows.map((row) => `${JSON.stringify(row)}\n`).join('')}`)
    } catch (error) {
      // 可能只写进去半行：下次写之前再看一眼
      checked.delete(path)
      throw error
    }
  }
  // 杀毒、备份软件会短暂占住文件：等一下再试一次
  const task = writing.then(once).catch(async () => { await new Promise((done) => setTimeout(done, 200)); await once() })
  writing = task.catch(() => undefined)
  return task
}

/** 每个任务这次打开软件以来，看图、对话花了多少积分；单条片子的上限靠它 */
const chatByJob = new Map<string, number>()
export const chatCreditsOf = (job: string) => chatByJob.get(job) ?? 0
function countChat(job: string | undefined, row: Record<string, unknown>) {
  if (!job || row.own === true || row.kind === 'image' || row.kind === 'video') return
  const credits = typeof row.credits === 'number' ? row.credits : typeof row.yuan === 'number' ? row.yuan * CREDITS_PER_YUAN : 0
  if (credits > 0) chatByJob.set(job, chatCreditsOf(job) + credits)
}

/** 往这个月的账本里加一行；只记模型、用量和当时的单价金额，记不上不影响干活。账本一直留着，不清 */
export function appendSpend(line: Record<string, unknown>) {
  const { job, product, feature } = owner.getStore() ?? {}
  const at = Date.now()
  // 有积分的马上算；别的平台要等估出价钱
  const known = typeof line.credits === 'number'
  if (known) countChat(job, line)
  const money = moneyOf(line).catch(() => ({}))
  if (!known) void money.then((found) => countChat(job, { ...line, ...found }))
  void write(fileOf(at), async () => [{
    at: new Date(at).toISOString(), ...line, ...(await money),
    ...(job ? { job } : {}), ...(product ? { product } : {}), ...(feature ? { feature } : {}),
  }]).catch((error) => console.warn('[spend] 有一笔花费没记进账本', String(error?.code || error?.name || '')))
}

/** 当时按单价表估多少钱；平台说了扣多少的、GRS.AI 有积分的不用估 */
async function moneyOf(line: Record<string, unknown>): Promise<Partial<SpendFill>> {
  if (line.own === true) return { yuan: 0 }
  if (typeof line.yuan === 'number' || line.end) return {}
  const platform = String(line.platform || 'grsai')
  if (platform === 'grsai' && typeof line.credits === 'number') return {}
  const { spendPrices } = await import('./spendPrices')
  return (await spendPrices.estimate({ ...(line as object), platform, model: String(line.model || '') })) ?? {}
}

/** 出成一张图记一笔。platform 不是 grsai 的按单价表估成元，表里没有的只记次数 */
const noted = new Set<string>()
export function noteImageSpend(model: string, purpose: string, platform = 'grsai', taskId?: string) {
  // 同一个任务回查、重下几次都只记一笔
  if (taskId) {
    if (noted.has(`${platform}|${taskId}`)) return
    noted.add(`${platform}|${taskId}`)
  }
  const credits = platform === 'grsai' ? GRSAI_IMAGE_PRICE[model] : undefined
  appendSpend({ kind: 'image', platform, model, purpose: purpose.slice(0, 60), ...(taskId ? { taskId } : {}), ...(credits ? { credits } : {}) })
}

/** 小扳手出图没有任务号，超时、没给图的查不回来：可能已经扣了，按单价估一笔，标上「说不准」。同一个错误层层往外抛只记一次 */
const notedErrors = new WeakSet<object>()
export function noteImageMaybePaid(charge: { capability: string; platform: string; model: string }, error: unknown) {
  if (charge.capability !== 'image' || charge.platform !== 'xibapi' || !isMaybePaid(error) || notedErrors.has(error as object)) return
  notedErrors.add(error as object)
  appendSpend({ kind: 'image', platform: charge.platform, model: charge.model, unsure: true })
}

/** 平台明说这一条扣了多少才算；别的数（比如余额）不拿来凑 */
function chargedCredits(raw: unknown): number | undefined {
  const root = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  for (const from of [root, root.data, root.usage, root.data?.usage]) {
    for (const key of ['credits_used', 'used_credits', 'credits_cost', 'cost_credits', 'consumed_credits']) {
      const value = from?.[key]
      if (value !== null && value !== '' && value !== undefined && Number.isFinite(Number(value))) return Number(value)
    }
  }
  return undefined
}

/** 小扳手、高瑞的任务信息里可能带 quota（扣了多少）：公开设置写明 500000 = 1 元。任务信息以外的 quota 可能是余额，不认 */
function chargedYuan(platform: string, raw: unknown): number | undefined {
  if (platform !== 'xibapi' && platform !== 'gaorui') return undefined
  const root = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  const task = [root.data, root].find((item) => item && typeof item === 'object' && item.task_id && item.status)
  const quota = task?.quota
  return typeof quota === 'number' && Number.isFinite(quota) && quota > 0 ? quota / 500_000 : undefined
}

/** 平台收下一条视频记一笔。各家积分不是一回事，不并进 GRS.AI 的合计 */
export function noteVideoSpend(input: { platform: string; model: string; seconds?: number; resolution?: string; taskId?: string; raw?: unknown }) {
  const { platform, model, seconds, resolution, taskId } = input
  const yuan = chargedYuan(platform, input.raw)
  const credits = chargedCredits(input.raw)
  appendSpend({ kind: 'video', platform, model, ...(seconds ? { seconds } : {}), ...(resolution ? { resolution } : {}), ...(taskId ? { taskId } : {}), ...(credits === undefined ? {} : { credits }), ...(yuan === undefined ? {} : { yuan, real: true }) })
}

/** 视频有结果了：没做成的（平台退没退不一定）、或这时才说扣了多少的，用同一个 taskId 再补一行 */
const ended = new Set<string>()
export function noteVideoEnd(input: { platform: string; model: string; taskId: string; failed: boolean; raw?: unknown }) {
  const { platform, model, taskId, failed } = input
  const credits = chargedCredits(input.raw)
  const yuan = chargedYuan(platform, input.raw)
  if ((!failed && credits === undefined && yuan === undefined) || ended.has(taskId)) return
  ended.add(taskId)
  appendSpend({ kind: 'video', platform, model, taskId, end: failed ? 'failed' : 'done', ...(credits === undefined ? {} : { credits }), ...(yuan === undefined ? {} : { yuan, real: true }) })
}

/** 用自己的订阅出图、对话：不花积分，只记次数 */
export function noteOwnUse(kind: 'image' | 'vision' | 'chat', model: string) {
  appendSpend({ kind, own: true, model })
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)
/** 坏行、不认识的行跳过，别的照算 */
function parseRow(line: string): SpendRow[] {
  try {
    const row = JSON.parse(line)
    const at = Date.parse(row?.at)
    if (!Number.isFinite(at)) return []
    const out: SpendRow = {
      at, model: String(row.model || ''), kind: text(row.kind), platform: text(row.platform), purpose: text(row.purpose), taskId: text(row.taskId), job: text(row.job), product: text(row.product), feature: text(row.feature), resolution: text(row.resolution),
      images: number(row.images), input: number(row.input), output: number(row.output), cached: number(row.cached), credits: number(row.credits), seconds: number(row.seconds), yuan: number(row.yuan), unitYuan: number(row.unitYuan), rate: number(row.rate), base: number(row.base),
      real: row.real === true || undefined, imported: row.imported === true || undefined, failed: row.failed === true || undefined, unsure: row.unsure === true || undefined,
      own: row.own === true || undefined, end: row.end === 'failed' || row.end === 'done' ? row.end : undefined,
    }
    for (const key of Object.keys(out) as Array<keyof SpendRow>) if (out[key] === undefined) delete out[key]
    return [out]
  } catch {
    return []
  }
}

/** 月底一个文件有几十 MB：读过的不重读，只读后来加的那几行 */
type Seen = { id: number; size: number; rows: SpendRow[] }
const seen = new Map<string, Seen>()
const reading = new Map<string, Promise<SpendRow[]>>()
async function readRows(path: string): Promise<SpendRow[]> {
  const running = reading.get(path)
  if (running) return running
  const task = (async () => {
    const file = await open(path, 'r')
    try {
      const { size, ino } = await file.stat()
      const before = seen.get(path)
      const known = before && before.id === ino && before.size <= size ? before : { size: 0, rows: [] as SpendRow[] }
      if (known.size === size) return known.rows
      const added = Buffer.alloc(size - known.size)
      const { bytesRead } = await file.read(added, 0, added.length, known.size)
      // 最后半行还没写完：下次再读
      const end = added.subarray(0, bytesRead).lastIndexOf(10) + 1
      const rows = known.rows.concat(added.subarray(0, end).toString('utf8').split('\n').flatMap(parseRow))
      seen.set(path, { id: ino, size: known.size + end, rows })
      return end < bytesRead ? rows.concat(parseRow(added.subarray(end, bytesRead).toString('utf8'))) : rows
    } finally {
      await file.close()
    }
  })().finally(() => reading.delete(path))
  reading.set(path, task)
  return task
}

async function monthFiles() {
  const names = await readdir(spendDir()).catch((error) => { if (error?.code === 'ENOENT') return [] as string[]; throw error })
  return names.filter((name) => FILE.test(name)).sort()
}

/** 账本原样的行；months = 最近几个月，不填是全部 */
export async function readSpendRows(months?: number): Promise<SpendRow[]> {
  await writing
  const files = await monthFiles()
  return (await Promise.all((months ? files.slice(-months) : files).map((name) => readRows(join(spendDir(), name))))).flat()
}

/** 以前没价、后来按价目补算的，和平台用量记录里的真实扣费，另放两个文件：原来的账一个字不改 */
const FILLS = 'chat-spend-fills.jsonl'
const REALS = 'chat-spend-real.jsonl'
async function readKeyed<T extends { yuan: number }>(name: string, last: boolean) {
  await writing
  const body = await readFile(join(spendDir(), name), 'utf8').catch((error) => { if (error?.code === 'ENOENT') return ''; throw error })
  const byKey = new Map<string, T>()
  const rows: SpendRow[] = []
  for (const line of body.split('\n')) {
    try {
      const row = JSON.parse(line)
      if (typeof row?.yuan !== 'number' || !Number.isFinite(row.yuan)) continue
      if (typeof row.key !== 'string') rows.push(...parseRow(line))
      else if (last || !byKey.has(row.key)) byKey.set(row.key, row)
    } catch {
      // 空行、坏行跳过
    }
  }
  return { byKey, rows }
}
export const readSpendFills = async () => (await readKeyed<SpendFill>(FILLS, false)).byKey
/** reals 对上的真实扣费（后写的为准）；added 账本漏记、从平台记录补进来的 */
export async function readSpendReals() {
  const { byKey, rows } = await readKeyed<SpendReal>(REALS, true)
  return { reals: byKey, added: rows }
}
export async function saveSpendFills(fills: Array<{ key: string } & SpendFill>) {
  const at = new Date().toISOString()
  if (fills.length) await write(FILLS, fills.map((fill) => ({ ...fill, at })))
}
export async function saveSpendReals(reals: Array<{ key: string } & SpendReal>, added: SpendRow[]) {
  const at = new Date().toISOString()
  const lines = [...reals.map((real) => ({ ...real, at })), ...added.map((row) => ({ ...row, at: new Date(row.at).toISOString() }))]
  if (lines.length) await write(REALS, lines)
}

/** 记的是元的出图（小扳手），按 1 元 = 20000 积分折算；记账时还不知道倍率的，现在知道了再乘 */
function imageCredits(row: SpendRow, rates: Record<string, number>) {
  if (row.kind !== 'image' || !row.platform || row.platform === 'grsai' || row.yuan === undefined) return row.credits
  return Math.round(row.yuan * (row.rate === undefined && !row.real ? rates[row.platform] ?? 1 : 1) * CREDITS_PER_YUAN)
}

function toEntries(rows: SpendRow[], rates: Record<string, number>): AiSpendEntry[] {
  const images = new Set<string>()
  return rows.flatMap((row) => {
    // 视频走别的平台，积分不能和 GRS.AI 的加在一起
    if (row.kind === 'video') return []
    // 别的平台的对话不按积分算，只在花费账本里看
    if (row.kind !== 'image' && row.platform && row.platform !== 'grsai') return []
    // 重启后又回查到同一张：只算一次
    if (row.kind === 'image' && row.taskId) {
      const key = `${row.platform}|${row.taskId}`
      if (images.has(key)) return []
      images.add(key)
    }
    const kind = row.kind === 'image' || row.kind === 'vision' || row.kind === 'chat' ? row.kind : (row.images || 0) > 0 ? 'vision' : 'chat'
    const credits = imageCredits(row, rates)
    return [{ at: row.at, kind, own: row.own === true, ...(credits === undefined ? {} : { credits }) }]
  })
}

/** from 以后的每一笔，和最早一笔的时间。还没有账本就是空的；读不出来会抛错 */
export async function readSpend(from: number): Promise<{ entries: AiSpendEntry[]; since?: number }> {
  const files = await monthFiles()
  if (!files.length) return { entries: [] }
  const { rates } = await (await import('./spendPrices')).spendPrices.book()
  const first = toEntries(await readRows(join(spendDir(), files[0]!)), rates)
  const entries = (await Promise.all(files.filter((name) => name >= fileOf(from)).map(async (name) => toEntries(await readRows(join(spendDir(), name)), rates)))).flat()
  return { entries: entries.filter((entry) => entry.at >= from), since: first[0]?.at ?? entries[0]?.at }
}
