/**
 * 成员在自己的电脑上用店铺、商品、达人、投放：数据和登录都在店主的电脑上，
 * 所以这些调用不在本机执行，经云端「电脑代办」交给店主的电脑（和网页版同一条路）。
 * 权限、过滤、操作记录都由云端和店主电脑做；这里只管转交、传文件和说清楚连不上的原因。
 */
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join } from 'node:path'
import { CLOUD_FILE_PREFIX, cloudFileRef } from '../../shared/cloud/relay'
import { SYNC_MAX_FILE_BYTES } from '../../shared/cloud/sync'
import { relayKeyOfChannel } from '../../shared/cloud/teamRules'

/** 整个在店主电脑上执行的功能 */
const OWNER_COMPUTER = new Set(['sellerInventory', 'storeProducts', 'storeEdits', 'imageResults', 'productCodes', 'brandTemplates', 'listingDrafts', 'productLaunch', 'tiktokCreatorHub', 'tiktokGmvMax', 'tiktokPublisher', 'liveAccounts'])
/** 内容中心别的都用本机的，只有经营数据在店主电脑上 */
const OWNER_METHODS = new Set(['overview', 'insights', 'listBriefs', 'latestBriefs', 'generateBrief'].map((name) => `contentHub.${name}`))
/** 平时用本机的；上新、上架页面要的是店主电脑上的那份，参数里带 { ownerComputer: true } */
const WHEN_ASKED = new Set(['productWatermark.listTemplates'])
/** 页面每秒都在读的进度：经云端来回，3 秒内同样的参数共用一次结果（和网页一样） */
const POLLED = new Set(['tiktokGmvMax.getSyncJob', 'tiktokCreatorHub.getSyncProgress', 'sellerInventory.getProgress', 'sellerInventory.dataVersion', 'liveAccounts.getProgress'])
const POLL_REUSE_MS = 3_000
/** 打开、另存店主电脑上的图片视频：先取到本机 */
const OPEN_FILE = new Set(['fs:saveFileAs', 'shell:openPath', 'shell:showItemInFolder'])

export const OWNER_OFFLINE = '店主的电脑不在线。店铺、商品、达人和投放的数据在店主电脑上，请店主打开 KLIPMILL 并登录后再试'
const SWITCHED = '电脑上换了账号，请重新打开这个页面'

const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.m4v': 'video/mp4',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsm': 'application/vnd.ms-excel', '.xls': 'application/vnd.ms-excel', '.csv': 'text/csv',
}
const EXT: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/bmp': '.bmp', 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm', 'video/x-matroska': '.mkv' }

type Filter = { name: string; extensions: string[] }
export type TeamRemoteDeps = {
  /** 现在登录的成员；没有就是空 */
  memberId: () => string | null
  call: (ns: string, method: string, args: unknown[], target?: 'desktop') => Promise<unknown>
  upload: (body: Uint8Array, mime: string) => Promise<{ fileId: string }>
  download: (fileId: string) => Promise<Uint8Array>
  cacheDir: () => string
  pickFile: (event: unknown, filter: Filter) => Promise<string | null>
  pickFolder: (event: unknown) => Promise<string | null>
  savePath: (event: unknown, name: string, filter: Filter) => Promise<string | null>
  openFolder: (path: string) => void
  /** 本机商品 id ↔ 云端商品 id */
  productToCloud: (localId: string) => Promise<string>
  productFromCloud: (cloudId: string) => Promise<string>
  hasProduct: (localId: string) => Promise<boolean>
  /** 记「哪条发布任务是用本机哪个视频建的」 */
  stateDir: () => string
  /** 建草稿时按来源补标题、封面、有没有人说话（剧情创意的任务只在本机） */
  describeDraft: (path: string, defaults: Record<string, any>) => Promise<Record<string, any>>
  /** tk创意室的一条成片 */
  creativeShot: (item: { taskId: string; shotId: string }) => Promise<{ path: string; posterPath?: string; productId?: string }>
}
type Draft = { path: string; defaults?: Record<string, any>; taskId?: string; shotId?: string }
/** 店主电脑上的视频路径 → 本机的原片 */
type Sent = Record<string, { path: string; taskId?: string; shotId?: string }>
const SENT_MAX = 5_000

const row = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, any>
const isFile = async (path: string) => Boolean((await stat(path).catch(() => null))?.isFile())
const today = () => new Date().toISOString().slice(0, 10)
/** 云端收到了请求，成没成都已经记过操作记录；只有根本没连上时才要本机补记 */
export const reachedCloud = (error: unknown) => (error as { remote?: unknown })?.remote === true

export function createTeamRemote(deps: TeamRemoteDeps) {
  /* ---------------------------------------------------------------- 调用 */
  async function call<T = any>(ns: string, method: string, args: unknown[]): Promise<T> {
    const member = deps.memberId()
    if (!member) throw new Error(SWITCHED)
    let result: unknown
    try {
      result = await deps.call(ns, method, args, ns === 'productLaunch' ? 'desktop' : undefined)
    } catch (error) {
      const { code, message } = error as { code?: string; message?: string }
      throw Object.assign(new Error(code === 'DESKTOP_OFFLINE' ? OWNER_OFFLINE : String(message || error)), { code, remote: code !== 'NETWORK' })
    }
    // 等结果时换了人：前一个人的数据不能给后面的人看
    if (deps.memberId() !== member) throw new Error(SWITCHED)
    return result as T
  }

  /* ---------------------------------------------------------------- 本机文件 → 店主电脑 */
  async function uploadFile(path: string) {
    if ((await stat(path)).size > SYNC_MAX_FILE_BYTES) throw new Error(`「${basename(path)}」超过 ${SYNC_MAX_FILE_BYTES / 1024 / 1024}MB，传不到店主的电脑，请先压缩一下`)
    const { fileId } = await deps.upload(await readFile(path), MIME[extname(path).toLowerCase()] || 'application/octet-stream')
    return cloudFileRef(fileId, basename(path))
  }
  /** 参数里本机有的图片、视频先传上去；本机没有的是店主电脑上的路径，原样带回去 */
  async function uploadLocal<T>(value: T): Promise<T> {
    if (typeof value === 'string') {
      if (value.length > 1_000 || value.startsWith(CLOUD_FILE_PREFIX) || !MIME[extname(value).toLowerCase()] || !isAbsolute(value) || !(await isFile(value))) return value
      return (await uploadFile(value)) as T
    }
    if (Array.isArray(value)) {
      const next = []
      for (const item of value) next.push(await uploadLocal(item))
      return next as T
    }
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
      const next: Record<string, unknown> = {}
      for (const [key, item] of Object.entries(value)) next[key] = await uploadLocal(item)
      return next as T
    }
    return value
  }

  /** 传图要一会儿：传完时换了人，就不能再拿后面那个人的身份去做 */
  async function send(ns: string, method: string, args: unknown[], prepare: (args: unknown[]) => Promise<unknown[]> = async (input) => input) {
    const member = deps.memberId()
    const ready = await uploadLocal(await prepare(args))
    if (deps.memberId() !== member) throw new Error(SWITCHED)
    return await call(ns, method, ready)
  }

  /* ---------------------------------------------------------------- 店主电脑上的文件 → 本机 */
  const files = new Map<string, { at: number; path: Promise<string> }>()
  const FILE_REUSE_MS = 10 * 60_000
  const FILE_RETRY_MS = 60_000
  const KEEP_MS = 7 * 24 * 60 * 60_000
  let active = 0
  const waiting: Array<() => void> = []
  let cleaned = false
  async function clean(dir: string) {
    if (cleaned) return
    cleaned = true
    for (const name of await readdir(dir).catch(() => [])) {
      const info = await stat(join(dir, name)).catch(() => null)
      if (info?.isFile() && Date.now() - info.mtimeMs > KEEP_MS) await rm(join(dir, name), { force: true }).catch(() => undefined)
    }
  }
  async function fetchFile(path: string, width?: number) {
    // 一页几十张图：一次只取几张，别把店主电脑的代办队列占满
    if (active >= 6) await new Promise<void>((resolve) => waiting.push(resolve))
    else active += 1
    try {
      const { fileId, mime } = await call<{ fileId: string; mime?: string }>('media', 'publish', [{ path, ...(width ? { width } : {}) }])
      const dir = join(deps.cacheDir(), 'owner-files')
      await mkdir(dir, { recursive: true })
      void clean(dir)
      const target = join(dir, `${createHash('sha1').update(fileId).digest('hex')}${EXT[mime || ''] || extname(path).toLowerCase()}`)
      if (!(await isFile(target))) {
        const body = await deps.download(fileId)
        const part = `${target}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
        await writeFile(part, body)
        await rename(part, target)
      }
      return target
    } finally {
      const next = waiting.shift()
      if (next) next()
      else active -= 1
    }
  }
  /** 店主电脑上的一个文件，取到本机缓存里，返回本机路径。取不到的一分钟内不再问 */
  async function ownerFile(path: string, width?: number): Promise<string> {
    const key = `${deps.memberId()}|${width || 0}|${path}`
    const hit = files.get(key)
    if (hit && Date.now() - hit.at < FILE_REUSE_MS) return hit.path
    const entry = { at: Date.now(), path: fetchFile(path, width) }
    files.set(key, entry)
    if (files.size > 5_000) files.delete(files.keys().next().value!)
    entry.path.catch(() => { entry.at = Date.now() - FILE_REUSE_MS + FILE_RETRY_MS })
    return entry.path
  }

  /* ---------------------------------------------------------------- 商品编号：店主电脑、本机各有一套，中间用云端的 */
  async function withCloudProducts(args: unknown[]) {
    const input = row(args[0])
    if (!Array.isArray(input.items)) return args
    const items = await Promise.all(input.items.map(async (item: any) => (item?.productId ? { ...item, productId: await deps.productToCloud(String(item.productId)) } : item)))
    return [{ ...input, items }, ...args.slice(1)]
  }
  /** 看板上的款在本机还没有的，去掉编号：点开时走 archive，会按店主电脑上的准确编号找 */
  async function mineOrNone(ownerId: string) {
    const id = await deps.productFromCloud(ownerId)
    return (await deps.hasProduct(id)) ? id : undefined
  }

  /* ---------------------------------------------------------------- 视频发布：任务在店主电脑上，视频多半在成员电脑上 */
  const sentFile = () => join(deps.stateDir(), 'team-sent-videos.json')
  let sent: Promise<Sent> | null = null
  const readSent = () => (sent ??= readFile(sentFile(), 'utf8').then((text) => JSON.parse(text) as Sent).catch((): Sent => ({})))
  async function rememberSent(rows: Array<[string, Sent[string]]>) {
    if (!rows.length) return
    const next = Object.fromEntries([...Object.entries(await readSent()), ...rows].slice(-SENT_MAX))
    sent = Promise.resolve(next)
    const part = `${sentFile()}.tmp`
    await mkdir(deps.stateDir(), { recursive: true })
    await writeFile(part, JSON.stringify(next))
    await rename(part, sentFile())
  }

  /** 店主电脑的商品 id → 云端 id；不会变，问过的不再问 */
  const cloudIds = new Map<string, string>()
  async function mineByOwnerId(ownerIds: unknown[]) {
    const member = deps.memberId()
    const ids = [...new Set(ownerIds.filter((id): id is string => typeof id === 'string' && Boolean(id)))]
    const fresh = ids.filter((id) => !cloudIds.has(`${member}|${id}`))
    if (fresh.length) {
      // 店主电脑是旧版时不认一次问多个：先按同一个编号用
      const found = await call<unknown>('products', 'cloudIdOf', [fresh]).catch(() => null)
      if (Array.isArray(found) && found.length === fresh.length) fresh.forEach((id, index) => cloudIds.set(`${member}|${id}`, String(found[index] || id)))
    }
    return new Map(await Promise.all(ids.map(async (id) => [id, await deps.productFromCloud(cloudIds.get(`${member}|${id}`) ?? id)] as const)))
  }

  const isTask = (value: any) => Boolean(value && typeof value === 'object' && 'sourceVideoPath' in value)
  /** 店主电脑给的发布任务：款式换成本机的编号，视频在本机有原片的用本机的 */
  async function mineTasks(value: any): Promise<any> {
    if (isTask(value)) return (await mineTasks([value]))[0]
    if (!Array.isArray(value)) return Array.isArray(value?.tasks) ? { ...value, tasks: await mineTasks(value.tasks) } : value
    if (!value.some(isTask)) return value
    const [products, videos] = await Promise.all([mineByOwnerId(value.map((task) => task?.localProductId)), readSent()])
    return await Promise.all(value.map(async (task) => {
      if (!isTask(task)) return task
      const from = Object.hasOwn(videos, task.sourceVideoPath) ? videos[task.sourceVideoPath] : undefined
      return {
        ...task,
        ...(task.localProductId ? { localProductId: products.get(task.localProductId) } : {}),
        ...(from && (await isFile(from.path)) ? { sourceVideoPath: from.path } : {}),
        ...(from?.shotId ? { sourceTaskId: from.taskId, sourceShotId: from.shotId } : {}),
      }
    }))
  }
  const withCloudProduct = async (value: any) => (value?.localProductId ? { ...value, localProductId: await deps.productToCloud(String(value.localProductId)) } : value)

  /** 一次只传一批：页面会同时来好几条，一起读进内存、一起占着店主电脑都不行 */
  let drafting: Promise<unknown> = Promise.resolve()
  function createDrafts(drafts: () => Promise<Draft[]>) {
    const run = drafting.then(async () => {
      const member = deps.memberId()
      const ready: Array<{ draft: Draft; path: string; input: Record<string, any> }> = []
      // 全部传完再建：传到一半断了，不会只建出几条
      for (const draft of await drafts()) {
        const { sourceVideoPath, ...defaults } = await deps.describeDraft(draft.path, draft.defaults || {})
        const path = String(sourceVideoPath || draft.path)
        const input = await uploadLocal({ paths: [path], defaults: await withCloudProduct(defaults) })
        ready.push({ draft, path, input })
      }
      if (deps.memberId() !== member) throw new Error(SWITCHED)
      const created: any[] = []
      for (const { draft, path, input } of ready) {
        try {
          const rows = await call<any[]>('tiktokPublisher', 'createDraftsFromPaths', [input])
          await rememberSent(rows.flatMap((task) => (task?.sourceVideoPath && task.sourceVideoPath !== path ? [[String(task.sourceVideoPath), { path, taskId: draft.taskId, shotId: draft.shotId }] as [string, Sent[string]]] : [])))
          created.push(...rows)
        } catch (error) {
          if (!created.length) throw error
          throw new Error(`前 ${created.length} 条已经建好，后面的没建成：${(error as Error)?.message || error}`)
        }
      }
      return await mineTasks(created)
    })
    drafting = run.catch(() => undefined)
    return run
  }

  /* ---------------------------------------------------------------- 经营数据：商品编号换成本机的，封面和跳转才对得上 */
  async function mineReport(value: any) {
    if (!value || typeof value !== 'object') return value
    const text = JSON.stringify(value)
    const found = [...text.matchAll(/\/products\/([\w-]+)/g)].map((hit) => hit[1])
    const ids = await mineByOwnerId([...found, ...Object.keys(value.productRoi || {}), ...(value.topProducts || []).map((item: any) => item?.productId)])
    const mine = (id: string) => ids.get(id) ?? id
    const next = JSON.parse(text.replace(/\/products\/([\w-]+)/g, (_all, id) => `/products/${mine(id)}`))
    if (next.productRoi) next.productRoi = Object.fromEntries(Object.entries(next.productRoi).map(([id, roi]) => [mine(id), roi]))
    if (Array.isArray(next.topProducts)) next.topProducts = next.topProducts.map((item: any) => ({ ...item, productId: mine(item.productId) }))
    return next
  }

  /* ---------------------------------------------------------------- 会弹选择框的：框在成员电脑上弹，数据在店主电脑上 */
  const SHEET: Filter = { name: 'Excel', extensions: ['xlsx'] }
  async function saveSheet(event: unknown, result: { count: number; name?: string; path?: string }) {
    const to = result.path ? await deps.savePath(event, result.name || `${today()}.xlsx`, SHEET) : null
    if (!to) return null
    await writeFile(to, await readFile(await ownerFile(result.path!))).catch((error) => {
      throw /EBUSY|EPERM|EACCES/.test(String(error?.code)) ? new Error('存不进去：这个文件可能正在 Excel 里开着，关掉再试，或者换个名字') : error
    })
    return to
  }
  const special: Record<string, (event: unknown, args: unknown[]) => Promise<unknown>> = {
    'storeEdits:exportSheet': async (event, args) => {
      const result = await call('storeEdits', 'exportSheetFile', args)
      const path = await saveSheet(event, result)
      return path ? { count: result.count, path } : null
    },
    'storeEdits:importSheet': async (event) => {
      const file = await deps.pickFile(event, SHEET)
      return file ? await call('storeEdits', 'importSheetFile', [await uploadFile(file)]) : null
    },
    'productCodes:export': async (event) => {
      const result = await call('productCodes', 'exportFile', [])
      if (!result.count) return { count: 0 }
      const path = await saveSheet(event, result)
      return path ? { count: result.count, path } : { count: result.count, canceled: true }
    },
    'productCodes:importPreview': async (event) => {
      const file = await deps.pickFile(event, { name: 'Excel', extensions: ['xlsx', 'xlsm', 'xls', 'csv'] })
      return file ? await call('productCodes', 'importPreviewFile', [await uploadFile(file)]) : null
    },
    'brandTemplates:export': async (event, args) => {
      const folder = await deps.pickFolder(event)
      if (!folder) return { count: 0 }
      const list = await call<Array<{ folder: string; name: string; path: string }>>('brandTemplates', 'exportFiles', args)
      for (const file of list) {
        // 名字是店主电脑给的：只当文件名用，不能跑到选的文件夹外面
        const dir = join(folder, basename(file.folder || '') || '.')
        await mkdir(dir, { recursive: true })
        await writeFile(join(dir, basename(file.name)), await readFile(await ownerFile(file.path)))
      }
      deps.openFolder(folder)
      return { count: list.length }
    },
    'brandTemplates:create': async (_event, args) => send('brandTemplates', 'create', args, withCloudProducts),
    'productLaunch:create': async (_event, args) => send('productLaunch', 'create', args, withCloudProducts),
    'plugin:tiktokPublisher:createDraftsFromPaths': (_event, args) => createDrafts(async () => (row(args[0]).paths || []).map((path: string) => ({ path: String(path), defaults: row(args[0]).defaults }))),
    'plugin:tiktokPublisher:createDrafts': (_event, args) => createDrafts(async () => await Promise.all((row(args[0]).items || []).map(async (item: any) => {
      const { path, posterPath, productId } = await deps.creativeShot(item)
      return { path, defaults: { posterPath, localProductId: productId, ...row(args[0]).defaults }, taskId: item.taskId, shotId: item.shotId }
    }))),
    'plugin:tiktokPublisher:updateTask': async (_event, args) => mineTasks(await send('tiktokPublisher', 'updateTask', args, async ([id, patch]) => [id, await withCloudProduct(patch)])),
    'plugin:tiktokPublisher:savePhotoPost': async (_event, args) => mineTasks(await send('tiktokPublisher', 'savePhotoPost', args, async ([input]) => [await withCloudProduct(input)])),
    'productCodes:board': async () => {
      const board = await call('productCodes', 'board', [])
      const items = await Promise.all((board.items as any[]).map(async (item) => (item.productId ? { ...item, productId: await mineOrNone(item.productId) } : item)))
      return { ...board, items }
    },
    'productCodes:overview': async () => {
      const data = await call('productCodes', 'overview', [])
      if (!Array.isArray(data?.suggestions)) return data
      return { ...data, suggestions: await Promise.all(data.suggestions.map(async (item: any) => ({ ...item, productId: await deps.productFromCloud(item.productId) }))) }
    },
    'productCodes:archive': async (_event, args) => {
      const result = await call('productCodes', 'archive', args)
      const id = await deps.productFromCloud(await call<string>('products', 'cloudIdOf', [result.productId]))
      if (!(await deps.hasProduct(id))) throw new Error('款式建好了，还没从店主电脑同步过来，过一两分钟再点')
      return { ...result, productId: id }
    },
  }

  /* ---------------------------------------------------------------- 入口 */
  const polls = new Map<string, { at: number; result: Promise<unknown> }>()
  function poll(key: string, run: () => Promise<unknown>) {
    const hit = polls.get(key)
    if (hit && Date.now() - hit.at < POLL_REUSE_MS) return hit.result
    const entry = { at: Date.now(), result: run() }
    polls.set(key, entry)
    if (polls.size > 200) polls.delete(polls.keys().next().value!)
    entry.result.catch(() => polls.get(key) === entry && polls.delete(key))
    return entry.result
  }

  /** 要交给店主电脑的返回结果；本机自己做的返回 null */
  function handle(event: unknown, channel: string, args: unknown[]): Promise<unknown> | null {
    if (Object.hasOwn(special, channel)) return special[channel]!(event, args)
    const key = relayKeyOfChannel(channel)
    if (!key) return null
    const name = `${key.ns}.${key.method}`
    if (WHEN_ASKED.has(name)) return row(args[0]).ownerComputer === true ? call(key.ns, key.method, []) : null
    if (OWNER_METHODS.has(name)) return call(key.ns, key.method, args).then(mineReport)
    if (!OWNER_COMPUTER.has(key.ns)) return null
    if (POLLED.has(name)) return poll(`${deps.memberId()}|${name}|${JSON.stringify(args)}`, () => call(key.ns, key.method, args))
    const result = send(key.ns, key.method, args)
    return key.ns === 'tiktokPublisher' ? result.then(mineTasks) : result
  }

  /** 打开、另存的文件本机没有：先从店主电脑取来，再照常做 */
  async function localArgs(channel: string, args: unknown[]): Promise<unknown[]> {
    if (!OPEN_FILE.has(channel)) return args
    const input = args[0]
    const path = String((typeof input === 'string' ? input : row(input).sourcePath) || '').trim()
    if (!path || (await isFile(path))) return args
    const local = await ownerFile(path)
    // 缓存里的名字是编号，另存时默认名还用原来的
    return [typeof input === 'string' ? local : { ...row(input), sourcePath: local, defaultFileName: row(input).defaultFileName || path.split(/[\\/]/).pop() }, ...args.slice(1)]
  }

  /** 别的页面（混剪成片库）在本机读、建发布任务时用：成员的在店主电脑上，店主自己返回 null */
  const publisher = () => (deps.memberId()
    ? { listTasks: async () => await mineTasks(await call('tiktokPublisher', 'listTasks', [])) as any[], createDraftsFromPaths: async (input: { paths: string[]; defaults?: Record<string, any> }) => await createDrafts(async () => input.paths.map((path) => ({ path, defaults: input.defaults }))) as any[] }
    : null)

  return { handle, localArgs, ownerFile, publisher }
}
export type TeamRemote = ReturnType<typeof createTeamRemote>
