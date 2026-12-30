/**
 * 一键上新的「做图」：交给批量做图那一套（照实拍图画、逐张核对、没过的拦下），这里只负责
 * 下单、找回已经下过的单、看做到哪了、把过了核对的图拿过来。不等它做完，由 service.ts 轮询。
 */
import { copyFile, mkdir } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { drawnOptions } from '../../../shared/brandLineup'
import { BRAND_LIVE_MAX_MAIN, usableOutputs, type BrandCreateInput, type BrandItemView, type BrandTemplatesState } from '../../../shared/brandTemplates'
import { homeMarket, shopMarketOf } from '../../../shared/shopMarket'
import { LAUNCH_BRAND_SHOTS, LAUNCH_BRAND_TEMPLATES, type LaunchItem, type LaunchJob, type LaunchVariant } from '../../../shared/productLaunch'

export type LaunchBrand = {
  state: () => Promise<Pick<BrandTemplatesState, 'kit' | 'items'>>
  get: (id: string) => Promise<BrandItemView | null>
  create: (input: BrandCreateInput) => Promise<BrandItemView[]>
  retry: (input: { id: string; key?: string }) => Promise<unknown>
}

export const NO_BRAND = '还没填品牌名。先到右上角「图片风格」填好并保存，再点重做；这一步没有扣点'

const running = (view: BrandItemView) => view.status === 'queued' || view.status === 'running'

/** 下单；已经下过的（软件中途关掉、上次没记下来）接着用，不重复扣点 */
export async function orderBrandImages(brand: LaunchBrand, job: LaunchJob, item: LaunchItem): Promise<string> {
  const known = item.brandItemId ? await brand.get(item.brandItemId) : null
  if (known) return known.id
  const { kit, items } = await brand.state()
  const lost = items.find((entry) => entry.launchItemId === item.id && !item.brandDropped?.includes(entry.id))
  if (lost) return lost.id
  if (!kit.updatedAt || !kit.brandName) throw new Error(NO_BRAND)
  const photos = item.sourceImages?.length ? item.sourceImages : item.source === 'upload' ? [item.sourceImagePath] : []
  const [created] = await brand.create({
    items: [{ ...(item.productId ? { productId: item.productId } : {}), name: item.productName, ...(photos.length ? { imagePaths: photos } : {}), ...(item.sellingPoints ? { facts: item.sellingPoints } : {}) }],
    templateIds: LAUNCH_BRAND_TEMPLATES,
    shots: LAUNCH_BRAND_SHOTS,
    giftBox: true,
    auto: true,
    ...(job.looks?.length ? { looks: job.looks } : {}),
    launchItemId: item.id,
    market: homeMarket(job.markets),
  })
  if (!created?.id) throw new Error('没有开始做图，请重试')
  return created.id
}

/** 重做这一步：只是有几张没画出来就接着补（只扣这几张）；都画好了还要重做，就整套重来 */
export async function redoBrandImages(brand: LaunchBrand, item: LaunchItem): Promise<'again' | 'resume'> {
  const view = item.brandItemId ? await brand.get(item.brandItemId) : null
  if (!view) return 'resume'
  if (running(view)) throw new Error('这一款还在做图，等它做完再重做')
  if (!view.copyError && !view.composeError && !Object.values(view.shots).some((shot) => shot.status === 'failed')) return 'again'
  await brand.retry({ id: view.id })
  return 'resume'
}

export type BrandProgress = { state: 'running' | 'failed' | 'waiting' | 'ready'; done: number; total: number; error?: string }
/** ready = 首图过了核对，可以提交；waiting = 做完了但首图被拦下 */
export function brandProgress(view: BrandItemView | null): BrandProgress {
  if (!view) return { state: 'failed', done: 0, total: 0, error: '做图记录被删了，点重做重新出图' }
  const shots = Object.values(view.shots)
  const count = { done: shots.filter((shot) => shot.status === 'done').length, total: shots.length }
  if (running(view)) return { state: 'running', ...count }
  if (view.ready) return { state: 'ready', ...count }
  if (view.held.length || view.status === 'confirm') return { state: 'waiting', ...count }
  return { state: 'failed', ...count, error: view.copyError || view.composeError || shots.find((shot) => shot.error)?.error || '图没有做出来，点重做再试一次' }
}

/** 能进店铺的图：没过核对的不要，备选首图留在做图记录里，不放进主图 */
export function brandPictures(view: BrandItemView): Required<Pick<LaunchItem, 'images' | 'brandDetail' | 'brandMarket' | 'variants'>> {
  const usable = usableOutputs(view)
  const main = usable.filter((output) => output.kind === 'main')
  const spare = new Set(main.filter((output) => output.key.startsWith('cover:')).slice(1))
  const options = drawnOptions(view.lineup)
  return {
    images: main.filter((output) => !spare.has(output)).slice(0, BRAND_LIVE_MAX_MAIN).map((output) => output.path),
    brandMarket: shopMarketOf(view.market),
    brandDetail: usable.filter((output) => output.kind === 'detail').map((output) => output.path),
    variants: options.length < 2 ? [] : options.map((option): LaunchVariant => ({ id: option.id, name: option.name, nameVi: option.nameVi || option.name, image: usable.find((output) => output.key === `option:${option.id}`)?.path })),
  }
}

/** 定下来的图拷一份：之后在做图记录里再改、再重画，不会动到正在上架的 */
export async function keepBrandPictures(dir: string, pictures: ReturnType<typeof brandPictures>): Promise<ReturnType<typeof brandPictures>> {
  await mkdir(dir, { recursive: true })
  const copied = new Map<string, string>()
  const keep = async (path: string) => {
    const known = copied.get(path)
    if (known) return known
    const target = join(dir, `${String(copied.size + 1).padStart(2, '0')}${extname(path) || '.jpg'}`)
    copied.set(path, target)
    await copyFile(path, target)
    return target
  }
  const all = async (paths: string[]) => {
    const out: string[] = []
    for (const path of paths) out.push(await keep(path))
    return out
  }
  const images = await all(pictures.images)
  const brandDetail = await all(pictures.brandDetail)
  const variants: LaunchVariant[] = []
  for (const variant of pictures.variants) variants.push({ ...variant, ...(variant.image ? { image: await keep(variant.image) } : {}) })
  return { images, brandDetail, brandMarket: pictures.brandMarket, variants }
}
