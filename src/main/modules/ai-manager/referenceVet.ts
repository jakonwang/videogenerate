/**
 * 爆款参考「体检」：抽帧拼成一张图，问一次看图模型，把标签存下来，挑参考时用。
 * 每条只看一次；没看成的不存，下次再看。不会自己开始：要有人调 vetReferences()。
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import PQueue from 'p-queue'
import { REFERENCE_VET_SYSTEM, REFERENCE_VET_VERSION, parseReferenceVet, referenceVetPrompt, type ReferenceVet } from '../../../shared/referenceVet'
import { createJsonStore } from '../content-hub/stores'
import type { ProductionReference } from './dailyProduction'

export type StoredVet = ReferenceVet & { at: number }
type Db = { schemaVersion: 1; vets: Record<string, StoredVet> }

const store = createJsonStore<Db>('ai-manager-reference-vet.json', () => ({ schemaVersion: 1, vets: {} }), (db) => ({
  schemaVersion: 1,
  vets: Object.fromEntries(Object.entries(db?.vets && typeof db.vets === 'object' ? db.vets : {}).flatMap(([id, item]) => {
    const vet = parseReferenceVet(item)
    return vet ? [[id, { ...vet, version: Number(item.version) || 0, at: Number(item.at) || 0 }]] : []
  })),
}))

const COLS = 4
const ROWS = 3
const CELL = 360
/** 只看前面这么久：照拍也只拍十几秒 */
const LOOK_SECONDS = 30
const TRIES = 2
/** 同时问几条 */
const PARALLEL = 4
const FFMPEG_MS = 120_000
/** 平时几秒到二十几秒答完；平台偶尔不回，早点重问 */
const SEE_MS = 75_000

export type VetReferenceItem = Pick<ProductionReference, 'creativeId' | 'source'>
type Deps = {
  now: () => number
  download: (reference: VetReferenceItem) => Promise<string>
  /** 从头到尾均匀取 12 格拼成一张图，返回看了多少秒 */
  sheet: (video: string, out: string) => Promise<number>
  see: (system: string, prompt: string, image: string) => Promise<string>
}

export async function contactSheet(video: string, out: string) {
  const [{ runFfmpeg }, { probeMedia }] = await Promise.all([import('../ffmpeg/runner'), import('../ffmpeg/probe')])
  const { durationSec } = await probeMedia(video)
  if (!(durationSec > 1)) throw new Error('参考视频打不开或太短')
  const seconds = Math.min(durationSec, LOOK_SECONDS)
  const height = Math.round((CELL * 16) / 9)
  // 每格取自己那一段的中间；声音常比画面长，画面不够时重复最后一帧，不留黑格
  const step = seconds / (COLS * ROWS)
  await runFfmpeg({
    args: ['-y', '-hide_banner', '-loglevel', 'error', '-threads', '2', '-ss', (step / 2).toFixed(3), '-i', video, '-vf', `tpad=stop=-1:stop_mode=clone,fps=${(1 / step).toFixed(5)}:round=down,scale=${CELL}:${height}:force_original_aspect_ratio=decrease,pad=${CELL}:${height}:(ow-iw)/2:(oh-ih)/2,tile=${COLS}x${ROWS}:padding=6:color=white`, '-frames:v', '1', '-q:v', '3', out],
    timeoutMs: FFMPEG_MS,
  })
  return seconds
}

const defaultDeps: Deps = {
  now: () => Date.now(),
  download: async (reference) => (await import('./productionSources')).downloadProductionReference(reference as ProductionReference),
  sheet: contactSheet,
  see: async (system, prompt, image) => {
    const [{ callVision, resolveVisionTarget }, { cloneRepo }] = await Promise.all([import('../mix-pool/tagger'), import('../clone/repo')])
    const target = resolveVisionTarget(await cloneRepo.getCredentials())
    if (!target) throw new Error('还没有配置看图模型，不能给参考做体检')
    return await callVision(target, system, [{ text: prompt }, { imagePath: image }], SEE_MS)
  },
}
let deps = defaultDeps

/** 看一条，不存。没答上来、答得不清楚就再问一次，还不行就报错 */
export async function vetReference(reference: VetReferenceItem): Promise<ReferenceVet> {
  const video = await deps.download(reference)
  const dir = await mkdtemp(join(tmpdir(), 'videogen-refvet-'))
  try {
    const image = join(dir, 'sheet.jpg')
    const prompt = referenceVetPrompt({ seconds: await deps.sheet(video, image), cells: COLS * ROWS })
    let problem: unknown = new Error('看图模型没答清楚')
    for (let i = 0; i < TRIES; i += 1) {
      const reply = await deps.see(REFERENCE_VET_SYSTEM, prompt, image).catch((error) => { problem = error; return '' })
      const vet = parseReferenceVet(reply)
      if (vet) return vet
    }
    throw problem
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** 正在看的：自动找参考和补画会同时要看同一条，共用一次，不付两次钱 */
const looking = new Map<string, Promise<void>>()
async function lookOnce(item: VetReferenceItem) {
  // 排队的时候可能别处已经看完了
  if (!looking.has(item.creativeId) && (await store.read()).vets[item.creativeId]?.version === REFERENCE_VET_VERSION) return
  let task = looking.get(item.creativeId)
  if (!task) {
    task = vetReference(item)
      .then((vet) => store.mutate((db) => { db.vets[item.creativeId] = { ...vet, at: deps.now() } }))
      .finally(() => { if (looking.get(item.creativeId) === task) looking.delete(item.creativeId) })
    looking.set(item.creativeId, task)
  }
  await task
}

/** 一次给一批参考体检，看完一条存一条，中途停了下次接着来。limit：这次最多看几条，每条要花一次看图的钱 */
export async function vetReferences(references: VetReferenceItem[], options: { limit: number; parallel?: number }): Promise<{ done: number; failed: Array<{ creativeId: string; error: string }> }> {
  const { vets } = await store.read()
  const ids = new Set<string>()
  const todo = references.filter((item) => vets[item.creativeId]?.version !== REFERENCE_VET_VERSION && !ids.has(item.creativeId) && ids.add(item.creativeId)).slice(0, Math.max(0, options.limit))
  const queue = new PQueue({ concurrency: Math.min(PARALLEL, Math.max(1, options.parallel ?? PARALLEL)) })
  const failed: Array<{ creativeId: string; error: string }> = []
  let done = 0
  await Promise.all(todo.map((item) => queue.add(async () => {
    try {
      await lookOnce(item)
      done += 1
    } catch (error) {
      failed.push({ creativeId: item.creativeId, error: String((error as Error)?.message || error).slice(0, 200) })
    }
  })))
  return { done, failed }
}

/** 看过的全部结果：参考编号 → 标签 */
export async function referenceVets(): Promise<Record<string, StoredVet>> {
  return (await store.read()).vets
}

export function setReferenceVetTestDependencies(next: Partial<Deps> | null) {
  deps = next ? { ...defaultDeps, ...next } : defaultDeps
  looking.clear()
  store.resetCache()
}
