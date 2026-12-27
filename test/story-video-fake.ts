/** 剧情创意流程测试共用：假引擎，不联网不花钱；每次「花钱」都记在 bought 里 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StoryJob } from '../src/shared/storyVideo'
import type { StoryEngine } from '../src/main/modules/story-video/types'

export const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
export function gate() {
  let open!: () => void
  const wait = new Promise<void>((done) => { open = done })
  return { wait, open }
}

export async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'story-video-'))
  process.env.VIDEOGENERATE_USER_DATA_DIR = root
  process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
  const { storyVideoService: service, setStoryVideoTestDependencies, resetStoryVideoForTest } = await import('../src/main/modules/story-video/service')
  const bought = { cast: [] as string[], shots: [] as string[], videos: [] as string[], composed: 0, thought: 0 }
  const notes: Array<string | undefined> = []
  const calls = { guard: [] as string[], inbox: [] as string[], avoid: [] as string[][], lines: [] as string[] }
  const base: StoryEngine = {
    product: async (id) => ({ id, name: '雪花戒指 E-33', photos: ['p.jpg'] }),
    think: async ({ avoid }) => {
      bought.thought += 1
      calls.avoid.push(avoid)
      return [1, 2, 3].map((n) => ({ id: `i${n}`, title: `点子${bought.thought}-${n}`, hook: '', twist: '', product: '', shots: 3, seconds: 9, people: 2 }))
    },
    write: async () => ({
      cast: [{ id: 'c1', name: '女主', look: '', prompt: 'w', gender: 'female' }, { id: 'c2', name: '前任', look: '', prompt: 'm', gender: 'male' }],
      shots: [
        { id: 's1', scene: '开场', cast: ['c1', 'c2'], product: 'none', seconds: 3, imagePrompt: 'a', videoPrompt: 'a', line: { mode: 'caption', text: 'mot', zh: '一' } },
        { id: 's2', scene: '说话', cast: ['c1'], product: 'seen', seconds: 3, imagePrompt: 'b', videoPrompt: 'b', line: { mode: 'speak', speaker: 'c1', text: 'hai', zh: '二' } },
        { id: 's3', scene: '变戒指', cast: [], product: 'morph', seconds: 3, imagePrompt: 'c', lastPrompt: 'd', videoPrompt: 'c' },
      ],
    }),
    translate: async ({ line, from }) => (from === 'zh' ? { ...line, text: `vi(${line.zh})` } : { ...line, zh: `zh(${line.text})` }),
    drawCast: async ({ cast, outPath, note }) => {
      bought.cast.push(cast.id)
      notes.push(note)
      writeFileSync(outPath, 'c')
    },
    drawShot: async ({ shot, outPath, lastOutPath, note }) => {
      bought.shots.push(shot.id)
      notes.push(note)
      writeFileSync(outPath, 'i')
      if (lastOutPath) writeFileSync(lastOutPath, 'l')
      return { images: lastOutPath ? 2 : 1 }
    },
    checkImage: async () => ({ ok: true }),
    videoModels: async () => ['m1', 'm2'],
    submitVideo: async ({ shot, modelId }) => {
      bought.videos.push(`${shot.id}:${modelId}`)
      return `task${bought.videos.length}`
    },
    queryVideo: async () => ({ status: 'done', url: 'u' }),
    download: async (_url, path) => {
      writeFileSync(path, 'v')
      return { sec: 4 }
    },
    checkTake: async () => ({ ok: true, heard: [{ from: 0, to: 1, text: 'x' }] }),
    compose: async ({ outPath, coverPath, shots }) => {
      bought.composed += 1
      calls.lines = shots.map(({ shot }) => shot.line?.text ?? '')
      writeFileSync(outPath, 'f')
      writeFileSync(coverPath, 'c')
      return { sec: 9 }
    },
    checkFinal: async () => (['product', 'lines', 'people', 'aiLabel'] as const).map((key) => ({ key, state: 'ok' as const })),
  }
  let engine = { ...base }
  type Extra = Omit<Parameters<typeof setStoryVideoTestDependencies>[0], 'engine'>
  let extra: Extra = {}
  const install = () => setStoryVideoTestDependencies({
    engine,
    redoGuard: async (ref) => void calls.guard.push(ref),
    approveInbox: async (ref) => void calls.inbox.push(ref),
    ...extra,
  })
  /** 换几个假的做法；不给就全部恢复正常，计数清零 */
  const use = (change: Partial<StoryEngine> = {}, more: Extra = {}) => {
    engine = { ...base, ...change }
    extra = more
    Object.assign(bought, { cast: [], shots: [], videos: [], composed: 0, thought: 0 })
    Object.assign(calls, { guard: [], inbox: [], avoid: [], lines: [] })
    notes.length = 0
    install()
  }
  /** 关掉软件再打开。旧的那一轮还挂在假引擎里，不会再往下走 */
  const restart = async (change: Partial<StoryEngine> = {}) => {
    await wait(40)
    resetStoryVideoForTest()
    engine = { ...base, ...change }
    install()
    await service.list()
  }
  const get = async (id: string) => (await service.list()).find((job) => job.id === id)!
  const until = async (id: string, fine: (job: StoryJob) => boolean) => {
    for (let i = 0; i < 800; i += 1) {
      const job = await get(id)
      if (fine(job)) return job
      await wait(5)
    }
    throw new Error(`等太久：${JSON.stringify(await get(id))}`)
  }
  const at = (id: string, status: StoryJob['status']) => until(id, (job) => {
    if (job.status === 'failed' && status !== 'failed') throw new Error(`没做成：${job.error}`)
    return job.status === status && !job.working?.length
  })
  const create = async () => (await service.create({ kind: 'drama', voice: 'speak', productId: 'p1', wish: `w${Math.random()}` })).id
  const board = async () => {
    const id = await create()
    await at(id, 'pick')
    await service.choose(id, 'i1')
    await at(id, 'board')
    return id
  }
  const review = async () => {
    const id = await board()
    await service.shoot(id)
    await at(id, 'review')
    return id
  }
  const reset = () => { Object.assign(bought, { cast: [], shots: [], videos: [], composed: 0 }) }
  const no = (task: Promise<unknown>, match: RegExp) => assert.rejects(task, match)
  return { root, service, bought, notes, calls, base, use, restart, get, until, at, create, board, review, reset, no }
}
