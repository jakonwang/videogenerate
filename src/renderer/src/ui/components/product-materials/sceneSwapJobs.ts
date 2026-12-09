/**
 * 拆图换景 · 换场景：批次在云端跑（和「AI 修图」同一套队列和计费），这里管列表、轮询，
 * 以及把合格的图放进「图片库 · 换景图」（电脑端拉回本机；网页服务器已经写好，只需刷新）。
 * 页面里的设置卡片和记录列表共用这一份状态。
 */
import { ref } from 'vue'
import type { SceneSwapBatch, SceneSwapInfo, SceneSwapScene } from '../../../../../shared/sceneSwap'

export type SwapSource = { path: string; name: string; materialId?: string }

const USER_ID = 'desktop-local'
const info = ref<SceneSwapInfo | null>(null)
const batches = ref<SceneSwapBatch[]>([])
const error = ref('')
const busy = ref(false)
const progress = ref({ done: 0, total: 0 })
const openId = ref('')
const imported = new Set<string>()
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
let users = 0

export const messageOf = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
const api = () => window.api.sceneSwap

async function loadInfo() {
  info.value = (await api().info()) as SceneSwapInfo
}

let collecting: Promise<void> = Promise.resolve()

/** 合格的新图进图片库；有新图就通知页面刷新图片库。一次只跑一轮，避免同一张图被导入两次 */
function collect() {
  const run = collecting.then(collectNow)
  collecting = run.catch(() => undefined)
  return run
}

async function collectNow() {
  const fresh = batches.value.flatMap((batch) =>
    batch.items
      .filter((item) => item.status === 'passed' && item.outputFileId && !imported.has(item.id))
      .map((item) => ({ key: item.id, fileId: item.outputFileId!, sourceName: item.sourceName, category: batch.materialCategory || 'general', derivedFromMaterialId: item.materialId, variantIndex: Number(/\d+$/.exec(item.sceneName)?.[0] || 1) })),
  )
  if (!fresh.length) return
  await window.api.productImageMaterials.importSceneResults({ userId: USER_ID, items: fresh })
  for (const item of fresh) imported.add(item.key)
  for (const listener of listeners) listener()
}

async function loadBatches() {
  batches.value = ((await api().list()) as SceneSwapBatch[]).filter((batch) => batch.origin === 'materials')
  await collect().catch((cause) => (error.value = messageOf(cause)))
}

function replace(next: SceneSwapBatch) {
  batches.value = [next, ...batches.value.filter((item) => item.id !== next.id)].sort((a, b) => b.createdAt - a.createdAt)
  void collect().catch((cause) => (error.value = messageOf(cause)))
}

async function guard(work: () => Promise<unknown>) {
  error.value = ''
  busy.value = true
  try {
    await work()
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    busy.value = false
  }
}

/** 传图 → 建批次（先免费试 2 张，满意再做完） */
async function start(input: { sources: SwapSource[]; category: string; sceneIds: string[]; random?: { text: string; variants: number }; mode?: 'keep' | 'blend'; size?: 'original' | '3:4' | '1:1' | '9:16' }) {
  let created: SceneSwapBatch | undefined
  await guard(async () => {
    progress.value = { done: 0, total: input.sources.length }
    const images = []
    for (const source of input.sources) {
      const { fileId } = (await api().upload(source.path)) as { fileId: string }
      images.push({ fileId, name: source.name, ...(source.materialId ? { materialId: source.materialId } : {}) })
      progress.value = { ...progress.value, done: progress.value.done + 1 }
    }
    created = (await api().create({
      task: 'scene',
      mode: input.mode ?? 'keep',
      size: input.size ?? 'original',
      matchLight: true,
      images,
      sceneIds: [...input.sceneIds],
      ...(input.random ? { random: { ...input.random } } : {}),
      origin: 'materials',
      materialCategory: input.category,
    })) as SceneSwapBatch
    replace(created)
    openId.value = created.id
    await loadInfo()
  })
  progress.value = { done: 0, total: 0 }
  return created
}

async function uploadScenes() {
  const files = (await api().pick('files')) as Array<{ path: string; name: string }>
  const added: SceneSwapScene[] = []
  if (!files.length) return added
  await guard(async () => {
    for (const file of files) {
      const { fileId } = (await api().upload(file.path)) as { fileId: string }
      added.push((await api().addScene({ fileId, name: file.name.replace(/\.[^.]+$/, '') })) as SceneSwapScene)
    }
    await loadInfo()
  })
  return added
}

const act = (id: string, action: 'run' | 'pause' | 'resume' | 'retrial') => guard(async () => replace((await api().action(id, action)) as SceneSwapBatch))
const actItem = (id: string, itemId: string, action: 'redo' | 'accept' | 'reject', reasons: string[]) => guard(async () => replace((await api().item(id, itemId, action, [...reasons])) as SceneSwapBatch))
const remove = (id: string) =>
  guard(async () => {
    await api().remove(id)
    batches.value = batches.value.filter((item) => item.id !== id)
    if (openId.value === id) openId.value = ''
  })
const exportItems = (files: Array<{ fileId: string; name: string }>) => api().exportResults(files) as Promise<{ canceled: boolean; count: number }>

const active = (batch: SceneSwapBatch) => batch.status !== 'paused' && batch.items.some((item) => item.status === 'queued' || item.status === 'running')

/** 页面打开期间：先读一次，之后有在跑的就每 4 秒刷新 */
function mount(onImported: () => void) {
  listeners.add(onImported)
  users += 1
  if (users === 1) {
    void Promise.all([loadInfo(), loadBatches()]).catch((cause) => (error.value = messageOf(cause)))
    timer = setInterval(() => {
      if (!document.hidden && !busy.value && batches.value.some(active)) void loadBatches().catch(() => undefined)
    }, 4000)
  }
  return () => {
    listeners.delete(onImported)
    users -= 1
    if (!users) clearInterval(timer)
  }
}

export function useSceneSwapJobs() {
  return { info, batches, error, busy, progress, openId, loadInfo, loadBatches, start, uploadScenes, act, actItem, remove, exportItems, mount }
}
