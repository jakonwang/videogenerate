/**
 * 网页版的商品管理（电脑在线时）：电脑端「商品管理」整个页面在网页上原样显示。
 *
 * - 店铺商品、改商品、换图和只做图、上架草稿、款号、发布计划：经电脑代办交给电脑执行（店铺登录和数据在电脑上）。
 * - 上新（白底图 → 出图、文案、视频）照旧在服务器引擎上建任务；记录里同时列出电脑上建的任务，看和处理时交给各自那边。
 * - 选图 / 拖图 / 表格：先传到云端，电脑执行前自动下载；导出的表格和图经云端下载。
 * - 打开店铺后台只能在电脑上。
 */
import { cloudFileRef } from '@shared/cloud/relay'
import type { DesktopApi } from './contract'
import { SELLER_CENTER_NOTE, proxyFor, type Methods } from '../desktopRelay'
import { fileBlob } from '../files'
import { downloadBlob } from '../platform'
import { cloud, errorMessage } from '../session'
import { toast } from '../toast'
import { zipFiles } from '../zip'
import { cloudFileIdOf, fileNameOf, pickFiles } from './files'
import launch from './productLaunch'

type Codes = DesktopApi['productCodes']
type Edits = DesktopApi['storeEdits']
type Brand = DesktopApi['brandTemplates']
type Launch = DesktopApi['productLaunch']
type Listing = DesktopApi['listingDrafts']

const onDesktop = <T>(ns: string, method: string, args: unknown[]) => cloud.relay.call<T>(ns, method, args)

/** 电脑上的软件有没有这些接口（5.0.264 起）：旧版会回「需要在电脑端完成 / 请更新」 */
export async function productManageSupport(waitMs = 20_000): Promise<'ok' | 'offline' | 'outdated'> {
  try {
    // 电脑忙着没回：当成不在线，别让页面一直等
    const answer = await Promise.race([onDesktop('storeProducts', 'shops', []).then(() => 'ok' as const), new Promise<'offline'>((resolve) => setTimeout(() => resolve('offline'), waitMs))])
    return answer
  } catch (error) {
    if ((error as { code?: string })?.code === 'DESKTOP_OFFLINE') return 'offline'
    // 店铺没登录之类的错误：接口是有的，让页面自己显示
    return /需要在电脑端完成|请更新 KLIPMILL|不支持的功能/.test(errorMessage(error)) ? 'outdated' : 'ok'
  }
}

/** 电脑数据目录里的文件经云端取回来 */
async function desktopFile(path: string) {
  const { fileId } = await onDesktop<{ fileId: string }>('media', 'publish', [{ path }])
  return await fileBlob(fileId)
}
async function pickSheet(extensions: string[]) {
  return (await pickFiles({ multiple: false, filters: [{ extensions }] }))[0]
}

/** 拖进来的图（blob: 临时路径）先传到云端，换成 cloudfile 引用 */
async function uploadDropped<T>(value: T): Promise<T> {
  if (typeof value === 'string') return (value.startsWith('blob:') ? cloudFileRef(await cloudFileIdOf(value), fileNameOf(value)) : value) as T
  if (Array.isArray(value)) return (await Promise.all(value.map(uploadDropped))) as T
  if (value && typeof value === 'object') return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, inner]) => [key, await uploadDropped(inner)]))) as T
  return value
}

/* ------------------------------------------------------------------ 款号 */

const PC_PRODUCT = 'pc:'
const productCodes = {
  importPreview: async () => {
    const file = await pickSheet(['xlsx', 'xlsm', 'xls', 'csv'])
    return file ? await onDesktop<Awaited<ReturnType<Codes['importPreview']>>>('productCodes', 'importPreviewFile', [file]) : null
  },
  exportSheet: async () => {
    const result = await onDesktop<{ count: number; name?: string; path?: string }>('productCodes', 'exportFile', [])
    if (result.path) downloadBlob(await desktopFile(result.path), result.name || '款号表.xlsx')
    return result
  },
  /** 电脑上的商品 id 在网页上打不开：先标出来，点开时由路由换成网页里的（webProductPage） */
  board: async () => {
    const board = await onDesktop<Awaited<ReturnType<Codes['board']>>>('productCodes', 'board', [])
    return { ...board, items: board.items.map((item) => (item.productId ? { ...item, productId: `${PC_PRODUCT}${item.productId}` } : item)) }
  },
  archive: async (code: string) => {
    const result = await onDesktop<Awaited<ReturnType<Codes['archive']>>>('productCodes', 'archive', [code])
    return { ...result, productId: await webProductId(result.productId) }
  },
} satisfies Partial<Codes>

/** 电脑上的商品 id → 网页（服务器引擎）里同一个商品的 id */
async function webProductId(desktopId: string) {
  const cloudId = await onDesktop<string>('products', 'cloudIdOf', [desktopId])
  const id = await cloud.relay.call<string>('products', 'localIdOf', [cloudId], 'server')
  const known = (await launch.products.list()) as Array<{ id: string }>
  if (!known.some((product) => product.id === id)) throw new Error('这个商品还没从电脑同步过来，过一两分钟再点')
  return id
}

/** 路由用：/products/pc:<电脑上的 id> → 网页里的商品页；换不了就留在原页面并说明 */
export async function webProductPage(id: string) {
  if (!id.startsWith(PC_PRODUCT)) return true
  try {
    return `/products/${encodeURIComponent(await webProductId(id.slice(PC_PRODUCT.length)))}`
  } catch (error) {
    toast(errorMessage(error))
    return false
  }
}

/** 款号接口：商品管理页和「我的款式」页用 */
export const productCodesPart = () => forPart('productCodes', productCodes)

/* ------------------------------------------------------------------ 店铺商品 */

const storeProducts = {
  openEditor: async () => {
    throw new Error(SELLER_CENTER_NOTE)
  },
}
const storeEdits = {
  exportSheet: async (input: Parameters<Edits['exportSheet']>[0]) => {
    const result = await onDesktop<{ count: number; name: string; path: string }>('storeEdits', 'exportSheetFile', [input])
    downloadBlob(await desktopFile(result.path), result.name)
    return result
  },
  importSheet: async () => {
    const file = await pickSheet(['xlsx'])
    return file ? await onDesktop<Awaited<ReturnType<Edits['importSheet']>>>('storeEdits', 'importSheetFile', [file]) : null
  },
} satisfies Partial<Edits>

/* ------------------------------------------------------------------ 换图和只做图 */

const brandTemplates = {
  create: async (input: Parameters<Brand['create']>[0]) => onDesktop<Awaited<ReturnType<Brand['create']>>>('brandTemplates', 'create', [await uploadDropped(input)]),
  export: async (ids: string[]) => {
    const files = await onDesktop<Array<{ folder: string; name: string; path: string }>>('brandTemplates', 'exportFiles', [ids])
    toast(`正在从电脑取 ${files.length} 张图…`)
    const packed: Array<{ name: string; blob: Blob }> = []
    for (const file of files) packed.push({ name: `${file.folder}/${file.name}`, blob: await desktopFile(file.path) })
    downloadBlob(await zipFiles(packed), `商品图_${new Date().toISOString().slice(0, 10)}.zip`)
    return { count: files.length }
  },
} satisfies Partial<Brand>

const listingDrafts = {
  addImages: async (input: Parameters<Listing['addImages']>[0]) => onDesktop<Awaited<ReturnType<Listing['addImages']>>>('listingDrafts', 'addImages', [await uploadDropped(input)]),
} satisfies Partial<Listing>

/* ------------------------------------------------------------------ 上新任务：服务器上的和电脑上的 */

type Job = NonNullable<Awaited<ReturnType<Launch['get']>>>
const desktopJobs = new Set<string>()
const onServer = <T>(method: string, args: unknown[]) => cloud.relay.call<T>('productLaunch', method, args, 'server')
const onPc = <T>(method: string, args: unknown[]) => cloud.relay.call<T>('productLaunch', method, args, 'desktop')
const rememberPc = (job: Job | null) => {
  if (job) desktopJobs.add(job.id)
  return job
}
const jobCall =
  <K extends 'retry' | 'skip' | 'setPaused' | 'pick' | 'rerenderLong' | 'approveImages'>(method: K) =>
  (input: Parameters<Launch[K]>[0]) =>
    (desktopJobs.has(input.jobId) ? onPc : onServer)<Awaited<ReturnType<Launch[K]>>>(method, [input])

const productLaunch = {
  ...launch.productLaunch,
  list: async () => {
    const [server, pc] = await Promise.allSettled([onServer<Job[]>('list', []), onPc<Job[]>('list', [])])
    if (server.status === 'rejected' && pc.status === 'rejected') throw server.reason
    const serverJobs = server.status === 'fulfilled' ? server.value : []
    const pcJobs = pc.status === 'fulfilled' ? pc.value : []
    pcJobs.forEach(rememberPc)
    return [...serverJobs, ...pcJobs].sort((a, b) => b.createdAt - a.createdAt)
  },
  get: async (id: string) => {
    if (desktopJobs.has(id)) return await onPc<Job | null>('get', [id])
    return (await launch.productLaunch.get(id)) ?? rememberPc(await onPc<Job | null>('get', [id]))
  },
  remove: (id: string) => (desktopJobs.has(id) ? onPc : onServer)<{ ok: true }>('remove', [id]),
  retry: jobCall('retry'),
  skip: jobCall('skip'),
  setPaused: jobCall('setPaused'),
  pick: jobCall('pick'),
  rerenderLong: jobCall('rerenderLong'),
  approveImages: jobCall('approveImages'),
} satisfies Partial<Launch>

/* ------------------------------------------------------------------ 装到页面上 */

/** 自己实现的方法优先，其余交给电脑 */
function forPart(ns: Parameters<typeof proxyFor>[0], own: object) {
  const relay = proxyFor(ns) as Record<string, unknown>
  return new Proxy(own as Record<string, unknown>, { get: (target, key) => (typeof key === 'string' && key in target ? target[key] : relay[key as string]) }) as Methods
}

export default {
  ...launch,
  productLaunch,
  // 换图和只做图在电脑上做，要用电脑上的商品 id；上新在服务器上做，用服务器里的
  products: { list: () => (/[?&]pane=brand\b/.test(location.hash) ? onDesktop<unknown[]>('products', 'list', []) : launch.products.list()) },
  storeProducts: forPart('storeProducts', storeProducts),
  storeEdits: forPart('storeEdits', storeEdits),
  imageResults: proxyFor('imageResults'),
  brandTemplates: forPart('brandTemplates', brandTemplates),
  listingDrafts: forPart('listingDrafts', listingDrafts),
  productCodes: productCodesPart(),
  productWatermark: proxyFor('productWatermark'),
}
