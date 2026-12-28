import { tagSpend } from '../clone/spendTag'
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { CloudClientError } from '../../../shared/cloud/client'
import { relayAllows, relayChannel, type RelayCall, type RelayNamespace, type RelayResult, parseCloudFileRef } from '../../../shared/cloud/relay'

/**
 * 电脑代办（实时）：网页上的 GMV Max、达人中心页面调用的功能由这台电脑执行（TikTok 登录在这里）。
 * 长轮询云端取请求，用和电脑端页面完全相同的 IPC 处理函数执行，再把结果交回。
 */

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
const handlers = new Map<string, Handler>()

/** Wraps ipcMain for a module's register function so its handlers can also serve web calls. */
export function recordIpcHandlers(ipc: IpcMain): IpcMain {
  return new Proxy(ipc, {
    get(target, prop, receiver) {
      if (prop === 'handle') {
        return (channel: string, handler: Handler) => {
          handlers.set(channel, handler)
          return target.handle(channel, handler as any)
        }
      }
      const value = Reflect.get(target, prop, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/**
 * Records every handler registered on ipcMain from now on (call once at startup, before registering).
 * Only the namespaces / methods RELAY_MODULES allows can ever be reached from the web.
 */
export function recordAllIpcHandlers(ipc: IpcMain) {
  const original = ipc.handle.bind(ipc)
  ipc.handle = ((channel: string, handler: Handler) => {
    const tagged = tagSpend(channel, handler as any) as Handler
    handlers.set(channel, tagged)
    return original(channel, tagged as any)
  }) as IpcMain['handle']
}

/** A handler that only the web can call (nothing in the desktop renderer uses it). */
export function registerRelayHandler(channel: string, handler: Handler) {
  handlers.set(channel, handler)
}

/** 仅测试使用 */
export function registerRelayHandlerForTest(channel: string, handler: Handler) {
  handlers.set(channel, handler)
}

type RelayClient = {
  next: (waitMs?: number) => Promise<{ calls: RelayCall[] }>
  result: (result: RelayResult) => Promise<unknown>
}
type ClientSource = () => Promise<RelayClient | null>

let clientSource: ClientSource = async () => {
  const session = await (await import('../../lib/cloudLicense')).getCloudSyncSession()
  return session?.canWrite ? session.client.relay : null
}

/** 仅测试使用：替换云端客户端 */
export function setRelayClientSource(source: ClientSource) {
  clientSource = source
}

/** Cloud files named in the arguments (`cloudfile:<id>/<name>`) are downloaded first and replaced by their local path. */
async function materializeCloudFiles(args: unknown[]): Promise<unknown[]> {
  return materializeCloudFileArgs(args, async (fileId, name) => (cloudFileDownloader ?? (await defaultCloudFileDownloader()))(fileId, name))
}

/** 参数里的云端文件引用下载到本地并换成本地路径（服务器上的复刻引擎也用） */
export async function materializeCloudFileArgs(args: unknown[], download: (fileId: string, name: string) => Promise<string>): Promise<unknown[]> {
  const refs = new Map<string, { fileId: string; name: string }>()
  const collect = (value: unknown) => {
    if (typeof value === 'string') {
      const ref = parseCloudFileRef(value)
      if (ref) refs.set(value, ref)
    } else if (Array.isArray(value)) value.forEach(collect)
    else if (value && typeof value === 'object') Object.values(value).forEach(collect)
  }
  args.forEach(collect)
  if (!refs.size) return args
  const local = new Map<string, string>()
  for (const [raw, ref] of refs) local.set(raw, await download(ref.fileId, ref.name))
  const swap = (value: unknown): unknown => {
    if (typeof value === 'string') return local.get(value) ?? value
    if (Array.isArray(value)) return value.map(swap)
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swap(v)]))
    return value
  }
  return args.map(swap)
}

type CloudFileDownloader = (fileId: string, name: string) => Promise<string>
let cloudFileDownloader: CloudFileDownloader | null = null
/** 仅测试使用：替换云端文件下载 */
export function setCloudFileDownloaderForTest(download: CloudFileDownloader | null) {
  cloudFileDownloader = download
}
async function defaultCloudFileDownloader(): Promise<CloudFileDownloader> {
  const [{ getCloudSyncSession }, { getAppPaths }, fs, path] = await Promise.all([import('../../lib/cloudLicense'), import('../../lib/paths'), import('node:fs/promises'), import('node:path')])
  return async (fileId, name) => {
    const dir = path.join(getAppPaths().dataDir, 'web-files', fileId)
    const target = path.join(dir, name)
    const exists = await fs.stat(target).then(() => true).catch(() => false)
    if (!exists) {
      const session = await getCloudSyncSession()
      if (!session) throw new Error('电脑端没有登录，无法下载网页选的文件')
      await fs.mkdir(dir, { recursive: true })
      await fs.writeFile(target, Buffer.from(await (await session.client.sync.downloadFile(fileId)).arrayBuffer()))
    }
    return target
  }
}

// A web page never runs on this computer, so progress events sent to the "sender" go nowhere.
const fakeEvent = { sender: { send: () => undefined, isDestroyed: () => false, id: -1 } } as unknown as IpcMainInvokeEvent

/**
 * 网页的商品页面（服务器引擎上）传来的是云端商品 id：这些调用先换成这台电脑上的商品 id。
 * 第一个参数是 id 本身，或带 productId 的对象。
 */
const PRODUCT_ID_CALLS = new Set(['contentHub.productOverview', 'contentHub.creativeGenes', 'contentHub.analyzeCreativeGenes', 'contentHub.saveProductMemory', 'contentHub.linkProductChannels'])
const PRODUCT_ITEM_CALLS = new Set(['brandTemplates.create', 'productLaunch.create'])
/** 发布草稿记的是哪个款：[第几个参数, 在里面的哪一格] */
const DRAFT_PRODUCT_CALLS: Record<string, [number, string?]> = { 'tiktokPublisher.createDraftsFromPaths': [0, 'defaults'], 'tiktokPublisher.updateTask': [1], 'tiktokPublisher.savePhotoPost': [0] }
async function toLocalProductIds(call: RelayCall, args: unknown[]): Promise<unknown[]> {
  // 成员电脑上选的款：带的是云端商品 id；网页选的本来就是这台电脑的 id，查不到时原样不动
  if (PRODUCT_ITEM_CALLS.has(`${call.ns}.${call.method}`)) {
    const input = args[0] as { items?: unknown } | undefined
    if (!Array.isArray(input?.items)) return args
    const { localProductIdForCloud } = await import('./service')
    const items = await Promise.all(input.items.map(async (item: any) => (typeof item?.productId === 'string' && item.productId ? { ...item, productId: await localProductIdForCloud(item.productId) } : item)))
    return [{ ...input, items }, ...args.slice(1)]
  }
  const draft = DRAFT_PRODUCT_CALLS[`${call.ns}.${call.method}`]
  if (draft) {
    const [index, key] = draft
    const input = args[index] as Record<string, any> | undefined
    const target = key ? input?.[key] : input
    if (typeof target?.localProductId !== 'string' || !target.localProductId) return args
    const { localProductIdForCloud } = await import('./service')
    const next = { ...target, localProductId: await localProductIdForCloud(target.localProductId) }
    return args.map((value, at) => (at === index ? (key ? { ...input, [key]: next } : next) : value))
  }
  if (!PRODUCT_ID_CALLS.has(`${call.ns}.${call.method}`) || !args.length) return args
  const { localProductIdForCloud } = await import('./service')
  const [first, ...rest] = args
  if (typeof first === 'string') return [await localProductIdForCloud(first), ...rest]
  if (first && typeof first === 'object' && typeof (first as { productId?: unknown }).productId === 'string') {
    return [{ ...(first as object), productId: await localProductIdForCloud((first as { productId: string }).productId) }, ...rest]
  }
  return args
}

/** 点数记在让做的人头上；成员只看得到分给他的店，看不到成本利润。店主的参数和结果原样 */
async function runAs(call: RelayCall, args: unknown[], handler: Handler) {
  const { withMember, withRelayMember } = await import('../../lib/teamMember')
  const run = async (...input: unknown[]) => await handler(fakeEvent, ...input)
  if (!call.actor) return await withMember(null, () => run(...args))
  const { runScoped } = await import('./teamScope')
  return await withRelayMember(call.ns, call.actor.memberId, () => runScoped(call.actor, call.ns, call.method, args, run))
}

export async function runRelayCall(call: RelayCall): Promise<RelayResult> {
  try {
    if (!relayAllows(call.ns, call.method)) return { id: call.id, ok: false, error: '这个操作需要在电脑端完成' }
    const handler = handlers.get(relayChannel(call.ns as RelayNamespace, call.method))
    if (!handler) return { id: call.id, ok: false, error: '电脑端版本不支持这个操作，请更新 KLIPMILL' }
    const args = await toLocalProductIds(call, await materializeCloudFiles(Array.isArray(call.args) ? call.args : []))
    // 批准的发布申请：内容和提交时不一样就不发
    if ('expect' in call && call.expect !== undefined) {
      if (call.ns !== 'tiktokPublisher' || call.method !== 'submit') return { id: call.id, ok: false, error: '这个操作不能走审批' }
      await (await import('./teamScopeStamp')).assertSameContent(call.expect, args[0])
    }
    let result = await runAs(call, args, handler)
    if (call.ns === 'tiktokPublisher' && call.method === 'listTasks') result = await (await import('./teamScopeStamp')).stampRows(result, call.actor)
    // Same shape the desktop page gets over IPC (structured clone ≈ JSON here).
    return { id: call.id, ok: true, result: result === undefined ? null : JSON.parse(JSON.stringify(result)) }
  } catch (error) {
    return { id: call.id, ok: false, error: String((error as Error)?.message ?? error).slice(0, 500) }
  }
}

let running = false
let stopped = false

/** Keeps a long poll open while this computer is signed in; stops quietly when signed out. */
export function startRelayWorker() {
  stopped = false
  if (running) return
  running = true
  void (async () => {
    while (!stopped) {
      const client = await clientSource().catch(() => null)
      if (!client) {
        await new Promise((resolve) => setTimeout(resolve, 30_000).unref?.())
        continue
      }
      try {
        const { calls } = await client.next(25_000)
        for (const call of calls) void runRelayCall(call).then((result) => client.result(result)).catch(() => undefined)
      } catch (error) {
        // Offline / server restart: back off a little, never spin.
        const wait = error instanceof CloudClientError && error.code === 'NETWORK' ? 10_000 : 5_000
        await new Promise((resolve) => setTimeout(resolve, wait).unref?.())
      }
    }
    running = false
  })()
}

export function stopRelayWorker() {
  stopped = true
}
