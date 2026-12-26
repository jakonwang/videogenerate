import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { referenceIdOf } from '../../../shared/dailyProduction'
import { normalizeViralCard, type ViralShootJob, type ViralShotCard } from '../../../shared/viralShoot'
import { scriptOf, type ViralScript } from '../../../shared/viralScripts'
import { getAppPaths } from '../../lib/paths'
import { readJsonFile } from '../../lib/storeJson'
import { createJsonStore } from '../content-hub/stores'
import { viralJobStore } from './jobStore'

/**
 * 爆款脚本库：看过拍法的参考都收进来，不另外花钱。
 * 任务放久了明细会清掉、看图记录只留 30 天，所以自己存一份。
 * 补图库的任务只留了一两段：整条的从看图记录里找回来，找不到先存一两段的，标上 partial。
 */
type Design = { at: number; design: string; /** 真实大小，毫米 */ mm?: number }
type Db = { schemaVersion: 1; scripts: Record<string, ViralScript>; /** 商品 id → 最近一次认出来的款式：任务明细清掉以后还要靠它认圈形 */ designs: Record<string, Design> }
const store = createJsonStore<Db>('viral-scripts.json', () => ({ schemaVersion: 1, scripts: {}, designs: {} }), (db) => ({
  schemaVersion: 1,
  scripts: Object.fromEntries(Object.entries(db?.scripts && typeof db.scripts === 'object' ? db.scripts : {}).filter(([, item]) => Array.isArray(item?.beats) && item.beats.length)),
  designs: Object.fromEntries(Object.entries(db?.designs && typeof db.designs === 'object' ? db.designs : {}).filter(([, item]) => typeof item?.design === 'string' && Number(item.at) > 0)),
}))

type Seen = { raw: any; seconds: number }
/** 看图记录里的整条拍法，按「总结」认；读过的文件不再读 */
const seenCards = new Map<string, Seen>()
const readFiles = new Set<string>()
async function readSeenCards() {
  const dir = join(getAppPaths().dbDir, 'viral-vision')
  const names = (await readdir(dir).catch(() => [] as string[])).filter((name) => /^card-\w+\.json$/.test(name) && !readFiles.has(name))
  for (let start = 0; start < names.length; start += 32) {
    await Promise.all(names.slice(start, start + 32).map(async (name) => {
      const value = (await readJsonFile<{ value?: Seen } | null>(join(dir, name), null).catch(() => null))?.value
      // 正在写、没读出来的下次再读
      if (!value) return
      readFiles.add(name)
      const summary = String(value.raw?.summary || '').trim()
      if (summary && Array.isArray(value.raw.shots) && Number(value.seconds) > 0) seenCards.set(summary, value)
    }))
  }
}

/** 查过一次、还是没有整条的任务，不用每轮都查 */
const checked = new Set<string>()
const cardOf = (job: ViralShootJob) => (job.card?.suitable && job.card.shots.length && !job.stock && job.sourceRef ? job.card : undefined)
/** 圈形耳环以前会把手拿的镜头换掉：换过的不是原片的拍法 */
const changed = (card: ViralShotCard) => card.shots.some((shot) => shot.calm)

/** 占比不到 10 的，整理拍法时当没量过丢掉了；它正是离得最远的，要留着 */
const withFar = (card: ViralShotCard, raw: any): ViralShotCard => ({
  ...card,
  shots: card.shots.map((shot) => {
    const pct = shot.closePct === undefined ? Number((raw.shots as any[]).find((one) => Math.abs(Number(one?.startSec) - shot.startSec) < 0.02)?.closePct) : 0
    return pct >= 1 && pct < 10 ? { ...shot, closePct: Math.round(pct) } : shot
  }),
})

async function collect(jobs: ViralShootJob[]) {
  const { scripts } = await store.read()
  const todo = jobs.filter((job) => {
    const id = referenceIdOf(job.sourceRef)
    return id && cardOf(job) && !checked.has(job.id) && (!scripts[id] || scripts[id]!.partial)
  })
  if (!todo.length) return
  await readSeenCards()
  const found = new Map<string, ViralScript>()
  for (const job of todo) {
    checked.add(job.id)
    const card = cardOf(job)!
    const id = referenceIdOf(job.sourceRef)!
    const kind = job.kind ?? 'earring'
    const seen = seenCards.get(card.summary.trim())
    const whole = seen && normalizeViralCard({ ...seen.raw, suitable: true }, seen.seconds, kind)
    const script = whole ? scriptOf({ id, kind, card: withFar(whole, seen.raw), at: job.createdAt })
      : changed(card) ? null
        : scriptOf({ id, kind, card, partial: Boolean(job.imagesOnly), at: job.createdAt })
    const before = found.get(id) ?? scripts[id]
    if (script && (!before || (before.partial && (!script.partial || script.beats.length > before.beats.length)))) found.set(id, script)
  }
  if (found.size) await store.mutate((db) => { for (const [id, script] of found) db.scripts[id] = script })
}

let collecting: Promise<void> | undefined

export const scriptLibrary = {
  /** 全部脚本：参考编号 → 整条拍法。先把新看完的收进来 */
  async list(): Promise<Record<string, ViralScript>> {
    collecting ??= viralJobStore.read().then((jobs) => collect([...jobs.values()])).finally(() => { collecting = undefined })
    await collecting.catch((error) => console.warn('[script-library] 新脚本没收进来', String((error as Error)?.message || error).slice(0, 200)))
    return (await store.read()).scripts
  },

  /** 各款认出来的款式和真实大小：商品 id → 最近一次认的 */
  async designs(): Promise<Map<string, { design: string; mm?: number }>> {
    const { designs } = await store.read()
    const newer: Record<string, Design> = {}
    for (const job of (await viralJobStore.read()).values()) {
      const design = job.kit?.design
      if (design && job.createdAt > ((newer[job.productId] ?? designs[job.productId])?.at ?? 0)) newer[job.productId] = { at: job.createdAt, design, ...(job.kit?.mm ? { mm: job.kit.mm } : {}) }
    }
    if (Object.keys(newer).length) await store.mutate((db) => { Object.assign(db.designs, newer) })
    return new Map(Object.entries({ ...designs, ...newer }).map(([id, { design, mm }]) => [id, { design, ...(mm ? { mm } : {}) }]))
  },
}

/** 测试用：模拟关掉软件再打开 */
export function resetScriptLibraryForTest() {
  store.resetCache()
  seenCards.clear()
  readFiles.clear()
  checked.clear()
  collecting = undefined
}
