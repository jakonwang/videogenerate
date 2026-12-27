import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'
import { decryptRuntimeString, encryptRuntimeString } from '../../lib/runtimeCrypto'
import { readImageTables, writeImageSheets } from '../product-codes/sheet'
import { productResearchService } from '../product-research/service'
import {
  detectFieldMap,
  emptySourcingTags,
  estimateAiCalls,
  factoryExcluded,
  finalizeScores,
  groupDuplicates,
  markTop,
  onTags,
  parsePrice,
  pickTop,
  runDigest,
  SOURCING_SCORE_BATCH,
  sortByScore,
  type SourcingFieldMap,
  type SourcingItem,
  type SourcingProfile,
  type SourcingOrigin,
  type SourcingRun,
  type SourcingReadGaps,
  type SourcingRunDetail,
  type SourcingSettings,
  type SourcingSource,
  type SourcingSourceColumn,
  type SourcingSourceKind,
  type SourcingSourcePreview,
  type SourcingWriteBackInput,
  type SourcingWriteBackResult,
  type SourcingDataCost,
  type SourcingTrendPlatform,
  addDataCost,
  emptyDataCost,
  isApiSource,
  isPageSource,
  isShopSource,
  splitSourceEntries,
  API_SOURCE_PAGE,
  type SourcingSourceEntry,
} from '../../../shared/sourcingPick'
import { justoneAccountUsage, justoneLocalUsage, justonePrices, justoneReady } from '../justone/client'
import {
  CostMeter,
  PAGE_SIZE_1688,
  convert1688Image,
  fetch1688ImagePage,
  fetch1688SearchPage,
  fetch1688ShopInfo,
  fetch1688ShopPage,
  fetchDouyinShopPage,
  fetchTaobaoShopPage,
  normalize1688ShopUrl,
  resolveDouyinShop,
  resolveTaobaoShop,
  searchTrend,
  fetchMarketSourcePage,
  isTransientFailure,
  withRetry,
  type PageResult,
} from './platforms'
import { effectiveModel, extractProfileTags, scoreBatch, sourcingVisionTarget } from './ai'
import {
  downloadFeishuFile,
  feishuColumnType,
  feishuImageUrl,
  feishuLink,
  feishuText,
  listFeishuFields,
  listFeishuRecords,
  resolveFeishuTable,
  updateFeishuRecords,
  type FeishuCredentials,
  type FeishuField,
  type FeishuRecord,
  type FeishuTable,
} from './feishu'
import { pageAsk } from '../../lib/pageAsk'
import { downloadImage, excelImage, runPool, saveThumbnail } from './images'
import { pausable, resumeWhenBack } from '../../lib/teamGate'

/** 从货源读出来的一行 */
type RawRow = {
  rowKey: string
  title: string
  priceText: string
  factory: string
  url?: string
  imageUrl?: string
  imageData?: Buffer
  purchaseValue?: string
  quantityValue?: string
  sales?: number
}

type SourceRead = { label: string; columns: SourcingSourceColumn[]; rows: RawRow[]; purchaseOptions: string[] }

type StoredSettings = { feishuAppId?: string; feishuAppSecret?: string }

const IMAGE_CONCURRENCY = 6
/** 导出时重新取高清原图：款数太多就用本机存的图，免得等太久、文件太大 */
const EXPORT_HD_LIMIT = 500
const EXPORT_HD_CONCURRENCY = 12
const EXPORT_HD_MS = 60_000
const SCORE_CONCURRENCY = 3
/** 货源预览读过的数据留 10 分钟，点「开始挑款」时不用再读一遍 */
const SOURCE_CACHE_MS = 10 * 60_000

function root() {
  return join(getAppPaths().dataDir, 'sourcing-pick')
}
const runsFile = () => join(root(), 'runs.json')
const profilesFile = () => join(root(), 'profiles.json')
const settingsFile = () => join(root(), 'settings.json')
const itemsFile = (runId: string) => join(root(), 'runs', `${runId}.json`)
const imageDir = (runId: string) => join(root(), 'images', runId)
const sampleDir = (profileId: string) => join(root(), 'samples', profileId)

/** 1688 这类接口货源：预览读过的页留着，开始挑款时不再花钱读 */
type ApiCache = { at: number; label: string; pages: Map<number, PageResult>; remoteTotal?: number; imgUrl?: string; previewCost?: SourcingDataCost; shopId?: string; named?: boolean }
type ApiSourceInput = { kind: SourcingSourceKind; input: string; options?: SourcingSource['options'] }
/** 多项货源一起预览时，同时读几项 */
const ENTRY_CONCURRENCY = 3
const API_COLUMNS: SourcingSourceColumn[] = [
  { name: '图片', type: 'image' },
  { name: '名称', type: 'text' },
  { name: '单价', type: 'number' },
  { name: '厂家', type: 'text' },
  { name: '链接', type: 'link' },
  { name: '销量', type: 'number' },
]
const API_FIELDS: SourcingFieldMap = { title: '名称', price: '单价', factory: '厂家', image: '图片', link: '链接', quantity: '', purchase: '' }
const DEFAULT_API_LIMIT = 100
type ReadWatch = { stopped?: () => boolean; onProgress?: (state: { rows: RawRow[]; entry: number; entries: number }) => void }
/** 一次挑款所有店铺 / 关键词合计最多读多少款（再多下图和 AI 评分都太久） */
const TOTAL_API_LIMIT = 5000
/** 连着几页都读不到，就认为这家店暂时读不了 */
const MAX_FAILED_STREAK = 3
const apiKey = (source: ApiSourceInput) =>
  `${source.kind}|${source.options?.mode === 'image' ? 'image' : 'keyword'}|${source.input.trim()}`

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

class SourcingPickService {
  private runs: SourcingRun[] = []
  private profiles: SourcingProfile[] = []
  private loaded: Promise<void> | null = null
  private items = new Map<string, SourcingItem[]>()
  private active = new Map<string, { cancel: boolean }>()
  private sourceCache = new Map<string, { at: number; read: SourceRead; fields?: FeishuField[]; table?: FeishuTable; records?: FeishuRecord[] }>()
  private saveTimers = new Map<string, NodeJS.Timeout>()
  private apiCache = new Map<string, ApiCache>()

  private ensureLoaded() {
    this.loaded ??= (async () => {
      this.runs = await readJsonFile<SourcingRun[]>(runsFile(), [])
      this.profiles = await readJsonFile<SourcingProfile[]>(profilesFile(), [])
      let changed = false
      for (const run of this.runs) {
        if (run.status === 'reading' || run.status === 'filtering' || run.status === 'scoring') {
          run.status = 'interrupted'
          run.stageText = '软件关闭时没跑完，点「继续」接着挑'
          changed = true
        }
      }
      if (changed) await this.saveRuns()
    })()
    return this.loaded
  }

  private saveRuns() {
    return writeJsonFile(runsFile(), this.runs)
  }

  private async loadItems(runId: string) {
    let list = this.items.get(runId)
    if (!list) {
      list = await readJsonFile<SourcingItem[]>(itemsFile(runId), [])
      this.items.set(runId, list)
    }
    return list
  }

  private async saveItems(runId: string) {
    const timer = this.saveTimers.get(runId)
    if (timer) clearTimeout(timer)
    this.saveTimers.delete(runId)
    await writeJsonFile(itemsFile(runId), this.items.get(runId) || [])
  }

  private scheduleSave(runId: string) {
    if (this.saveTimers.has(runId)) return
    this.saveTimers.set(runId, setTimeout(() => void this.saveItems(runId).catch(() => undefined), 1500))
  }

  private run(runId: string) {
    const run = this.runs.find((item) => item.id === runId)
    if (!run) throw new Error('挑款记录不存在')
    return run
  }

  // ===== 设置 =====

  private async storedSettings() {
    return readJsonFile<StoredSettings>(settingsFile(), {})
  }

  async getSettings(): Promise<SourcingSettings> {
    const stored = await this.storedSettings()
    return { feishuAppId: stored.feishuAppId || '', feishuAppSecretSet: Boolean(stored.feishuAppSecret) }
  }

  async saveSettings(input: { feishuAppId?: string; feishuAppSecret?: string }): Promise<SourcingSettings> {
    const stored = await this.storedSettings()
    if (input.feishuAppId !== undefined) stored.feishuAppId = input.feishuAppId.trim()
    if (input.feishuAppSecret) {
      const secret = input.feishuAppSecret.trim()
      // 系统加密不可用时（极少见）退回明文，加前缀区分
      stored.feishuAppSecret = encryptRuntimeString(secret) ?? `plain:${secret}`
    }
    await writeJsonFile(settingsFile(), stored)
    this.sourceCache.clear()
    return this.getSettings()
  }

  private async feishuCredentials(): Promise<FeishuCredentials> {
    const stored = await this.storedSettings()
    const raw = stored.feishuAppSecret || ''
    const appSecret = raw.startsWith('plain:') ? raw.slice(6) : raw ? decryptRuntimeString(raw) || '' : ''
    if (!stored.feishuAppId || !appSecret) throw new Error('FEISHU_NOT_CONFIGURED')
    return { appId: stored.feishuAppId, appSecret }
  }

  // ===== 画像 =====

  async listProfiles(): Promise<SourcingProfile[]> {
    await this.ensureLoaded()
    return [...this.profiles].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async saveProfile(input: Partial<SourcingProfile> & { name: string }): Promise<SourcingProfile> {
    await this.ensureLoaded()
    const now = Date.now()
    const existing = input.id ? this.profiles.find((item) => item.id === input.id) : undefined
    const id = existing?.id || randomUUID()
    const dir = sampleDir(id)
    await mkdir(dir, { recursive: true })
    // 样图复制进画像目录，原图删了也不影响
    const sampleImages: string[] = []
    for (const path of (input.sampleImages || []).slice(0, 20)) {
      if (!path || !existsSync(path)) continue
      if (path.startsWith(dir)) {
        sampleImages.push(path)
        continue
      }
      const target = join(dir, `${randomUUID()}${extname(path).toLowerCase() || '.jpg'}`)
      await copyFile(path, target)
      sampleImages.push(target)
    }
    const profile: SourcingProfile = {
      id,
      name: input.name.trim() || '未命名画像',
      sampleImages,
      description: String(input.description || '').trim(),
      tags: input.tags || existing?.tags || emptySourcingTags(),
      maxPrice: input.maxPrice && input.maxPrice > 0 ? input.maxPrice : undefined,
      excludeFactories: (input.excludeFactories || []).map((item) => item.trim()).filter(Boolean),
      quantity: Math.max(1, Math.round(Number(input.quantity) || 5)),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    }
    // 去掉不再用的样图文件
    for (const old of existing?.sampleImages || []) if (!sampleImages.includes(old)) await rm(old, { force: true }).catch(() => undefined)
    this.profiles = [profile, ...this.profiles.filter((item) => item.id !== id)]
    await writeJsonFile(profilesFile(), this.profiles)
    return profile
  }

  async deleteProfile(id: string) {
    await this.ensureLoaded()
    this.profiles = this.profiles.filter((item) => item.id !== id)
    await writeJsonFile(profilesFile(), this.profiles)
    // 挑款记录里有画像快照，样图仍要留给记录用；只有没有记录引用时才删
    if (!this.runs.some((run) => run.profileId === id)) await rm(sampleDir(id), { recursive: true, force: true }).catch(() => undefined)
    return true
  }

  /**
   * 云端同步拉下来的画像（另一台电脑或网页上建的 / 改的）：保留 id 和时间，样图复制进画像目录。
   * sampleImages 是已经下载到本机的路径。
   */
  async applySyncedProfile(input: SourcingProfile): Promise<SourcingProfile> {
    await this.ensureLoaded()
    const dir = sampleDir(input.id)
    await mkdir(dir, { recursive: true })
    const existing = this.profiles.find((item) => item.id === input.id)
    const sampleImages: string[] = []
    for (const path of (input.sampleImages || []).slice(0, 20)) {
      if (!path || !existsSync(path)) continue
      const target = path.startsWith(dir) ? path : join(dir, basename(path))
      if (!existsSync(target)) await copyFile(path, target)
      if (!sampleImages.includes(target)) sampleImages.push(target)
    }
    for (const old of existing?.sampleImages || []) if (!sampleImages.includes(old)) await rm(old, { force: true }).catch(() => undefined)
    const profile: SourcingProfile = { ...input, sampleImages, excludeFactories: input.excludeFactories || [], tags: input.tags || emptySourcingTags() }
    this.profiles = [profile, ...this.profiles.filter((item) => item.id !== input.id)]
    await writeJsonFile(profilesFile(), this.profiles)
    return profile
  }

  async extractTags(input: { sampleImages: string[]; description: string }) {
    const target = await sourcingVisionTarget()
    return extractProfileTags(target, { sampleImages: input.sampleImages.filter((path) => existsSync(path)), description: input.description })
  }

  // ===== 货源 =====

  private async readFeishu(input: string) {
    const credentials = await this.feishuCredentials()
    const table = await resolveFeishuTable(credentials, input)
    const fields = await listFeishuFields(credentials, table)
    const records = await listFeishuRecords(credentials, table)
    const columns: SourcingSourceColumn[] = fields.map((field) => ({ name: field.field_name, type: feishuColumnType(field) }))
    return { table, fields, records, columns }
  }

  private feishuRows(records: FeishuRecord[], fields: SourcingFieldMap): RawRow[] {
    return records.map((record) => {
      const f = record.fields
      return {
        rowKey: record.record_id,
        title: feishuText(f[fields.title]).trim(),
        priceText: feishuText(f[fields.price]).trim(),
        factory: feishuText(f[fields.factory]).trim(),
        url: fields.link ? feishuLink(f[fields.link]) || undefined : undefined,
        imageUrl: fields.image ? feishuImageUrl(f[fields.image]) || undefined : undefined,
        purchaseValue: fields.purchase ? feishuText(f[fields.purchase]) : undefined,
        quantityValue: fields.quantity ? feishuText(f[fields.quantity]) : undefined,
      }
    })
  }

  private readExcel(path: string, fields?: SourcingFieldMap): Promise<SourceRead> {
    return readFile(path).then((buffer) => {
      const tables = readImageTables(buffer)
      const table = [...tables].sort((a, b) => b.rows.length - a.rows.length)[0]
      if (!table || !table.rows.length) throw new Error('表格里没有读到商品，请确认第一行是表头')
      const columns: SourcingSourceColumn[] = table.header.map((name, i) => {
        const values = table.rows.slice(0, 50).map((row) => row.cells[i]).filter(Boolean)
        const type: SourcingSourceColumn['type'] = values.length && values.every((value) => /^https?:\/\//i.test(value))
          ? (values.every((value) => /\.(jpe?g|png|webp)(\?|$)/i.test(value)) ? 'image' : 'link')
          : values.length && values.every((value) => parsePrice(value) !== undefined && /^[\d.,¥￥元\s-]+$/.test(value)) ? 'number' : 'text'
        return { name, type }
      })
      const embedded = table.rows.some((row) => row.image)
      if (embedded) columns.push({ name: '（表格里的图片）', type: 'image' })
      const map = fields || detectFieldMap(columns)
      const col = (name: string) => table.header.indexOf(name)
      const rows: RawRow[] = table.rows.map((row) => {
        const cell = (name: string) => (col(name) >= 0 ? row.cells[col(name)] || '' : '')
        const imageCell = map.image && map.image !== '（表格里的图片）' ? cell(map.image) : ''
        return {
          rowKey: `${table.sheet}!${row.row}`,
          title: cell(map.title),
          priceText: cell(map.price),
          factory: cell(map.factory),
          url: map.link ? cell(map.link) || undefined : undefined,
          imageUrl: /^https?:\/\//i.test(imageCell) ? imageCell : undefined,
          imageData: map.image === '（表格里的图片）' || !imageCell ? row.image?.data : undefined,
        }
      })
      return { label: `${path.split(/[\\/]/).pop()} › ${table.sheet}`, columns, rows, purchaseOptions: [] }
    })
  }

  async previewSource(input: { kind: SourcingSourceKind; input: string; options?: SourcingSource['options'] }): Promise<SourcingSourcePreview> {
    const value = input.input.trim()
    if (!value) throw new Error(input.kind === 'excel' ? '请选择 Excel 文件' : isShopSource(input.kind) ? `请粘贴${API_SOURCE_PAGE[input.kind]?.name || ''}店铺链接` : input.kind === '1688search' || input.kind === 'taobao' || input.kind === 'aliexpress' || isPageSource(input.kind) ? (input.options?.mode === 'image' ? '请选择一张商品图' : '请输入关键词') : '请粘贴链接')
    if (isApiSource(input.kind)) return this.previewApi({ kind: input.kind, input: value, options: input.options })
    if (input.kind === 'feishu') {
      const { table, fields, records, columns } = await this.readFeishu(value)
      const map = detectFieldMap(columns)
      const rows = this.feishuRows(records, map)
      const purchaseField = fields.find((field) => field.field_name === map.purchase)
      const purchaseOptions = (purchaseField?.property?.options || []).map((option) => option.name)
      const read: SourceRead = { label: table.name, columns, rows, purchaseOptions }
      this.sourceCache.set(`feishu|${value}`, { at: Date.now(), read, fields, table, records })
      return this.preview('feishu', read, map)
    }
    if (input.kind === 'excel') {
      const read = await this.readExcel(value)
      this.sourceCache.set(`excel|${value}`, { at: Date.now(), read })
      return this.preview('excel', read, detectFieldMap(read.columns))
    }
    throw new Error('不支持的货源')
  }

  private preview(kind: SourcingSourceKind, read: SourceRead, fields: SourcingFieldMap): SourcingSourcePreview {
    return {
      kind,
      label: read.label,
      total: read.rows.length,
      withImage: read.rows.filter((row) => row.imageUrl || row.imageData).length,
      factories: new Set(read.rows.map((row) => row.factory).filter(Boolean)).size,
      columns: read.columns,
      fields,
      purchaseOptions: read.purchaseOptions,
    }
  }

  // ===== 1688 等接口货源 =====

  private async pagePrice(kind: SourcingSourceKind, mode?: string) {
    // 飞瓜、蝉妈妈读的是用户自己登录的页面，不扣点
    if (isPageSource(kind)) return { fen: 0, points: 0 }
    const path = kind === '1688search' && mode === 'image' ? '/api/1688/search-item-by-image/v1' : API_SOURCE_PAGE[kind]?.path || '/api/1688/search-item-list/v2'
    const prices = await justonePrices()
    const price = prices.prices.find((item) => item.path === path)
    return { fen: price?.fen ?? 10, points: price?.points ?? 0 }
  }

  /** 接口货源拆成多项：一行一家店 / 一个关键词 */
  private apiEntries(source: ApiSourceInput): ApiSourceInput[] {
    const list = splitSourceEntries(source.kind, source.input, source.options?.mode)
    if (!list.length) throw new Error(isShopSource(source.kind) ? '请粘贴店铺链接' : '请输入关键词')
    return list.map((input) => ({ kind: source.kind, input, options: source.options }))
  }

  /** 多项合在一起的名字：只显示前两项 */
  private combinedLabel(labels: string[]) {
    if (labels.length <= 1) return labels[0] || '货源'
    return `${labels.slice(0, 2).join(' + ')}${labels.length > 2 ? ` 等 ${labels.length} 项` : ''}`
  }

  /** 拿到（或建好）某一项货源的分页读取器 */
  private async apiSource(source: ApiSourceInput, meter: CostMeter, stopped?: () => boolean) {
    const key = apiKey(source)
    let cache = this.apiCache.get(key)
    if (cache && Date.now() - cache.at > SOURCE_CACHE_MS) cache = undefined
    const value = source.input.trim()
    if (!cache) {
      if (source.kind === '1688shop') {
        const info = await withRetry(() => fetch1688ShopInfo(normalize1688ShopUrl(value), meter))
        cache = { at: Date.now(), label: `1688 店铺 · ${info.name}`, pages: new Map(), named: true }
      } else if (source.kind === 'douyinshop') {
        const shop = await withRetry(() => resolveDouyinShop(value, meter))
        cache = { at: Date.now(), label: `抖音店铺 · ${shop.name || shop.id}`, pages: new Map(), shopId: shop.id, named: Boolean(shop.name) }
      } else if (source.kind === 'taobaoshop') {
        const shop = await withRetry(() => resolveTaobaoShop(value, meter))
        // 详情里不一定有店名（实测 v7 没给），先用「卖家 ID」顶上，读到商品时有店名再换
        cache = { at: Date.now(), label: `淘宝店铺 · ${shop.name || `卖家 ${shop.id.split('|')[0]}`}`, pages: new Map(), shopId: shop.id, named: Boolean(shop.name) }
      } else if (source.kind === 'taobao' || source.kind === 'aliexpress' || isPageSource(source.kind)) {
        cache = { at: Date.now(), label: `${API_SOURCE_PAGE[source.kind]!.name}搜索「${value}」`, pages: new Map() }
      } else if (source.options?.mode === 'image') {
        if (!existsSync(value)) throw new Error('找不到这张图片，请重新选择')
        cache = { at: Date.now(), label: `1688 以图搜 · ${basename(value)}`, pages: new Map(), imgUrl: await withRetry(() => convert1688Image(value, meter)) }
      } else {
        cache = { at: Date.now(), label: `1688 搜索「${value}」`, pages: new Map() }
      }
      this.apiCache.set(key, cache)
    }
    const shopName = cache.label.replace(/^1688 店铺 · /, '')
    const current = cache
    const fetchPage = async (page: number) => {
      const hit = current.pages.get(page)
      if (hit) return hit
      let result: PageResult
      if (source.kind === 'feigua') {
        // 只在电脑端加载（用到 Electron 窗口）；服务器引擎上会提示到电脑端读取
        const { fetchFeiguaPage } = await import('./feigua')
        result = await fetchFeiguaPage(value, page, stopped)
      } else if (source.kind === 'chanmama') {
        const { fetchChanmamaPage } = await import('./chanmama')
        result = await fetchChanmamaPage(value, page, stopped)
      } else if (source.kind === 'douyinshop' || source.kind === 'taobaoshop') {
        const shopPage = await withRetry(() => (source.kind === 'douyinshop' ? fetchDouyinShopPage(current.shopId!, page, meter) : fetchTaobaoShopPage(current.shopId!, page, meter)))
        // 链接里只有 ID 时，用读到的商品里带的店铺名补上
        if (!current.named && shopPage.shopName) {
          current.label = `${source.kind === 'douyinshop' ? '抖音' : '淘宝'}店铺 · ${shopPage.shopName}`
          current.named = true
        }
        const name = current.named || source.kind === 'taobaoshop' ? current.label.replace(/^\S+店铺 · /, '') : ''
        result = { ...shopPage, rows: shopPage.rows.map((row) => ({ ...row, factory: row.factory || name })) }
      } else {
        result = await withRetry(() =>
          source.kind === 'taobao' || source.kind === 'aliexpress'
            ? fetchMarketSourcePage(source.kind, value, page, meter)
            : source.kind === '1688shop'
              ? fetch1688ShopPage(normalize1688ShopUrl(value), shopName, page, meter)
              : current.imgUrl
                ? fetch1688ImagePage(current.imgUrl, page, undefined, meter)
                : fetch1688SearchPage(value, page, undefined, meter),
        )
      }
      current.pages.set(page, result)
      if (result.total !== undefined) current.remoteTotal = result.total
      return result
    }
    return { cache: current, fetchPage }
  }

  private emptyEntryText(kind: SourcingSourceKind) {
    return isShopSource(kind) ? '这个店铺没有读到商品，确认链接是不是这家店的' : '没有搜到商品，换个关键词试试'
  }

  private async previewApi(source: ApiSourceInput): Promise<SourcingSourcePreview> {
    if (!isPageSource(source.kind) && !justoneReady()) throw new Error(`读取${API_SOURCE_PAGE[source.kind]?.name || ''}数据要先登录 KLIPMILL 账号（按次扣点，相同内容 24 小时内重复读取免费）`)
    const list = this.apiEntries(source)
    const meter = new CostMeter()
    const results: SourcingSourceEntry[] = []
    const firstRows: PageResult['rows'][] = []
    /** 同一家店填了两次（比如一次粘商品链接、一次填店铺 ID）：平台总数只算一次 */
    const sameShop: string[] = []
    // 飞瓜、蝉妈妈只有一个页面窗口，关键词一个一个读
    await runPool(list, isPageSource(source.kind) ? 1 : ENTRY_CONCURRENCY, async (entry, index) => {
      const entryMeter = new CostMeter()
      try {
        const { cache, fetchPage } = await this.apiSource(entry, entryMeter)
        const first = await fetchPage(1)
        // 预览花的钱记在这一项上，开始挑款时算进这次挑款的数据费用
        cache.previewCost = addDataCost(cache.previewCost || emptyDataCost(), entryMeter.value)
        firstRows[index] = first.rows
        sameShop[index] = cache.shopId || cache.label
        results[index] = { input: entry.input, label: cache.label, ok: first.rows.length > 0, error: first.rows.length ? undefined : this.emptyEntryText(entry.kind), count: first.rows.length, remoteTotal: cache.remoteTotal, hasMore: first.hasNext }
      } catch (error) {
        results[index] = { input: entry.input, label: entry.input, ok: false, error: errorText(error), count: 0, hasMore: false }
      } finally {
        meter.addTotal(entryMeter.value)
      }
    })
    const ok = results.filter((item) => item.ok)
    if (!ok.length) {
      const first = results[0]?.error || this.emptyEntryText(source.kind)
      throw new Error(list.length > 1 ? `${list.length} 项都没读到。第 1 项：${first}` : first)
    }
    const rows: RawRow[] = []
    const seen = new Set<string>()
    for (const page of firstRows) for (const row of page || []) if (!seen.has(row.rowKey)) { seen.add(row.rowKey); rows.push(row) }
    const price = await this.pagePrice(source.kind, source.options?.mode)
    const counted = new Set<string>()
    const remoteTotal = ok.every((item) => item.remoteTotal !== undefined)
      ? results.reduce((sum, item, i) => {
          if (!item.ok || counted.has(sameShop[i])) return sum
          counted.add(sameShop[i])
          return sum + (item.remoteTotal || 0)
        }, 0)
      : undefined
    const read: SourceRead = { label: this.combinedLabel(ok.map((item) => item.label)), columns: API_COLUMNS, rows, purchaseOptions: [] }
    return {
      ...this.preview(source.kind, read, { ...API_FIELDS }),
      api: {
        remoteTotal,
        hasMore: ok.some((item) => item.hasMore),
        pageSize: API_SOURCE_PAGE[source.kind]?.size || PAGE_SIZE_1688,
        pageFen: price.fen,
        pagePoints: price.points,
        spent: meter.value,
        entries: list.length > 1 || results.some((item) => !item.ok) ? results : undefined,
      },
    }
  }

  /** 读接口货源：每一项（每家店 / 每个关键词）各读前 limit 款，合在一起去重 */
  private async readApiRows(source: SourcingSource, meter: CostMeter, watch: ReadWatch = {}): Promise<{ label: string; rows: RawRow[]; gaps?: SourcingReadGaps }> {
    const limit = Math.max(1, Math.min(2000, Math.floor(source.options?.limit || DEFAULT_API_LIMIT)))
    const list = this.apiEntries(source)
    const rows: RawRow[] = []
    const seen = new Set<string>()
    const labels: string[] = []
    const errors: string[] = []
    let missedPages = 0
    const pageSize = API_SOURCE_PAGE[source.kind]?.size || PAGE_SIZE_1688
    // 每读一页就检查一次「停止」，并把读到多少款报给界面（不然要等所有店读完才看得到变化）
    const checkStop = () => {
      if (watch.stopped?.()) throw new Error('CANCELLED')
    }
    let entryIndex = 0
    for (const entry of list) {
      entryIndex += 1
      if (rows.length >= TOTAL_API_LIMIT) break
      try {
        const { cache, fetchPage } = await this.apiSource(entry, meter, watch.stopped)
        if (cache.previewCost) {
          meter.addTotal(cache.previewCost)
          cache.previewCost = undefined
        }
        let taken = 0
        const room = () => taken < limit && rows.length < TOTAL_API_LIMIT
        const take = (result: PageResult) => {
          for (const row of result.rows) {
            if (!room()) break
            if (seen.has(row.rowKey)) continue
            seen.add(row.rowKey)
            rows.push(row)
            taken += 1
          }
          watch.onProgress?.({ rows, entry: entryIndex, entries: list.length })
        }
        // 每页已经重试过几次；还读不到就先跳过接着读后面的，最后再补读一遍，不让一页失败拖垮整家店
        const failed: number[] = []
        let streak = 0
        /** 读到一半遇到次数用完、没权限这类错误：已经读到的留下，这一项就读到这里 */
        let cutShort = ''
        for (let page = 1; room(); page += 1) {
          const lastPage = cache.remoteTotal ? Math.ceil(cache.remoteTotal / pageSize) : 0
          if (lastPage && page > lastPage) break
          checkStop()
          let result: PageResult
          try {
            result = await fetchPage(page)
          } catch (error) {
            if (!isTransientFailure(error)) {
              if (!taken || errorText(error) === 'CANCELLED') throw error
              cutShort = errorText(error)
              break
            }
            failed.push(page)
            if (++streak >= MAX_FAILED_STREAK) break
            continue
          }
          streak = 0
          take(result)
          if (!result.hasNext) break
        }
        for (const page of cutShort ? [] : failed) {
          if (!room()) break
          checkStop()
          try {
            take(await fetchPage(page))
          } catch (error) {
            if (!isTransientFailure(error)) throw error
            missedPages += 1
          }
        }
        if (!taken && failed.length) throw new Error('平台采集失败，请稍后重试')
        if (taken) labels.push(cache.label)
        if (cutShort) errors.push(`${entry.input.slice(0, 40)}：读到 ${taken} 款后停了，${cutShort}`)
      } catch (error) {
        if (errorText(error) === 'CANCELLED') throw error
        // 只填了一项就直接报错；多项时跳过读不到的那家，其余照常挑
        if (list.length === 1) throw error
        errors.push(`${entry.input.slice(0, 40)}：${errorText(error)}`)
        console.warn('[sourcing] skip source entry', entry.input, errorText(error))
      }
    }
    if (!rows.length && errors.length) throw new Error(`都没读到商品。${errors[0]}`)
    const gaps = missedPages || errors.length ? { pages: missedPages, items: missedPages * pageSize, entries: errors } : undefined
    return { label: source.label || this.combinedLabel(labels), rows, gaps }
  }

  /** 按用户确认过的列映射读货源（预览时读过的直接用缓存） */
  private async readSourceRows(source: SourcingSource, meter = new CostMeter(), watch: ReadWatch = {}): Promise<{ label: string; rows: RawRow[]; gaps?: SourcingReadGaps }> {
    if (isApiSource(source.kind)) return this.readApiRows(source, meter, watch)
    const key = `${source.kind}|${source.input.trim()}`
    const cached = this.sourceCache.get(key)
    const fresh = cached && Date.now() - cached.at < SOURCE_CACHE_MS ? cached : undefined
    if (source.kind === 'feishu') {
      // 缓存里存的是原始记录；按用户确认过的列映射重算
      if (fresh?.records) return { label: fresh.read.label, rows: this.feishuRows(fresh.records, source.fields) }
      const { table, records } = await this.readFeishu(source.input.trim())
      return { label: table.name, rows: this.feishuRows(records, source.fields) }
    }
    if (source.kind === 'excel') {
      const read = await this.readExcel(source.input.trim(), source.fields)
      return { label: read.label, rows: read.rows }
    }
    throw new Error('不支持的货源')
  }

  // ===== 挑款 =====

  async listRuns(): Promise<SourcingRun[]> {
    await this.ensureLoaded()
    // 以前的记录没存代表图：第一次打开列表时补一次
    let filled = false
    for (const run of [...this.runs]) {
      if (run.topImages || !run.total || this.active.has(run.id)) continue
      const items = this.items.get(run.id) ?? await readJsonFile<SourcingItem[]>(itemsFile(run.id), [])
      Object.assign(run, runDigest(items))
      filled = true
    }
    if (filled) await this.saveRuns()
    return [...this.runs].sort((a, b) => b.createdAt - a.createdAt)
  }

  async getRun(runId: string): Promise<SourcingRunDetail> {
    await this.ensureLoaded()
    return { run: this.run(runId), items: await this.loadItems(runId) }
  }

  async start(input: { profileId: string; source: SourcingSource; origin?: SourcingOrigin }): Promise<SourcingRun> {
    await this.ensureLoaded()
    const profile = this.profiles.find((item) => item.id === input.profileId)
    if (!profile) throw new Error('请先保存爆款画像')
    if (!profile.sampleImages.length && !onTags(profile.tags, 'elements').length) throw new Error('爆款画像里至少要有样图或元素标签')
    await sourcingVisionTarget()
    const run: SourcingRun = {
      id: randomUUID(),
      name: `${profile.name} × ${input.source.label || '货源'}`,
      profileId: profile.id,
      origin: input.origin?.kind === 'shopBattle' && input.origin.runId ? { kind: 'shopBattle', runId: String(input.origin.runId), directionId: String(input.origin.directionId || ''), label: String(input.origin.label || '').slice(0, 120) } : undefined,
      profile: JSON.parse(JSON.stringify(profile)),
      source: input.source,
      status: 'reading',
      stageText: '正在读取货源',
      total: 0,
      toScore: 0,
      scored: 0,
      rejected: 0,
      groups: 0,
      picked: 0,
      aiCalls: 0,
      createdAt: Date.now(),
    }
    this.runs.unshift(run)
    this.items.set(run.id, [])
    await this.saveRuns()
    void this.execute(run.id)
    return run
  }

  async resume(runId: string) {
    await this.ensureLoaded()
    const run = this.run(runId)
    if (this.active.has(runId)) return run
    run.status = run.total ? 'filtering' : 'reading'
    run.error = undefined
    await this.saveRuns()
    void this.execute(runId)
    return run
  }

  /**
   * 补读货源：按现在的重试规则把接口货源再读一遍（可以换一个读取数量），只把这次挑款里还没有的款加进来，
   * 接着下图、合并、AI 评分；已经评过的款不动。24 小时内读过的页免费。
   */
  async refill(runId: string, limit?: number) {
    await this.ensureLoaded()
    const run = this.run(runId)
    if (this.active.has(runId)) return run
    if (!isApiSource(run.source.kind)) throw new Error('只有 1688、淘宝、抖音等接口货源可以补读')
    if (limit) run.source = { ...run.source, options: { ...run.source.options, limit: Math.max(1, Math.min(2000, Math.floor(limit))) } }
    run.status = 'reading'
    run.stageText = '正在补读货源'
    run.error = undefined
    await this.saveRuns()
    void this.execute(runId, true)
    return run
  }

  // ===== 飞瓜登录（只在电脑端） =====

  async feiguaStatus() {
    const { feiguaStatus, checkFeiguaLogin } = await import('./feigua')
    const status = feiguaStatus()
    return status.checkedAt ? status : checkFeiguaLogin()
  }

  async checkFeigua() {
    const { checkFeiguaLogin } = await import('./feigua')
    return checkFeiguaLogin()
  }

  async openFeiguaLogin() {
    const { openFeiguaLogin } = await import('./feigua')
    return openFeiguaLogin()
  }

  // ===== 蝉妈妈登录（只在电脑端） =====

  async chanmamaStatus() {
    const { chanmamaStatus, checkChanmamaLogin } = await import('./chanmama')
    const status = chanmamaStatus()
    return status.checkedAt ? status : checkChanmamaLogin()
  }

  async checkChanmama() {
    const { checkChanmamaLogin } = await import('./chanmama')
    return checkChanmamaLogin()
  }

  async openChanmamaLogin() {
    const { openChanmamaLogin } = await import('./chanmama')
    return openChanmamaLogin()
  }

  async importChanmamaCookies(text: string) {
    const { importChanmamaCookies } = await import('./chanmama')
    return importChanmamaCookies(text)
  }

  async renameRun(runId: string, name: string): Promise<SourcingRun> {
    await this.ensureLoaded()
    const run = this.run(runId)
    const next = String(name || '').trim().slice(0, 80)
    if (!next) throw new Error('名称不能为空')
    run.name = next
    await this.saveRuns()
    return run
  }

  async cancel(runId: string) {
    await this.ensureLoaded()
    const flag = this.active.get(runId)
    if (flag) flag.cancel = true
    return true
  }

  async removeRun(runId: string) {
    await this.ensureLoaded()
    await this.cancel(runId)
    this.runs = this.runs.filter((item) => item.id !== runId)
    this.items.delete(runId)
    await this.saveRuns()
    await rm(itemsFile(runId), { force: true }).catch(() => undefined)
    await rm(imageDir(runId), { recursive: true, force: true }).catch(() => undefined)
    return true
  }

  private async execute(runId: string, refill = false) {
    const run = this.run(runId)
    const flag = pausable()
    this.active.set(runId, flag)
    const stopped = () => flag.cancel
    // 补读时读货源失败：原来的结果还在，不把整次挑款标成失败
    let refillReading = false
    try {
      let items = await this.loadItems(runId)
      const profile = run.profile

      // 1. 读货源（补读时只加这次挑款里还没有的款）
      let added = 0
      if (refill && items.length) refillReading = true
      if (!items.length || refill) {
        run.status = 'reading'
        run.stageText = refill ? '正在补读货源' : '正在读取货源'
        const meter = new CostMeter()
        const stageBase = run.stageText
        const knownKeys = new Set(items.map((item) => item.rowKey))
        let read: { label: string; rows: RawRow[]; gaps?: SourcingReadGaps }
        try {
          read = await pageAsk(`sourcing:${runId}`, () => this.readSourceRows(run.source, meter, {
            stopped,
            onProgress: ({ rows, entry, entries }) => {
              const fresh = refill ? rows.filter((row) => !knownKeys.has(row.rowKey)).length : rows.length
              const where = entries > 1 ? `第 ${entry}/${entries} 项 · ` : ''
              const cost = meter.value.fen ? ` · 数据费 ¥${(meter.value.fen / 100).toFixed(2)}` : ''
              run.stageText = refill ? `${stageBase} · ${where}已读 ${rows.length} 款，新货 ${fresh} 款${cost}` : `${stageBase} · ${where}已读 ${rows.length} 款${cost}`
            },
          }), { user: false, stop: stopped })
        } finally {
          run.dataCost = addDataCost(run.dataCost || emptyDataCost(), meter.value)
        }
        const { label } = read
        const known = new Set(items.map((item) => item.rowKey))
        const rows = read.rows.filter((row) => !known.has(row.rowKey))
        run.source.label ||= label
        run.readGaps = read.gaps
        const fresh: SourcingItem[] = rows.map((row) => ({
          id: randomUUID(),
          rowKey: row.rowKey,
          title: row.title,
          price: parsePrice(row.priceText),
          priceText: row.priceText,
          factory: row.factory,
          url: row.url,
          imageUrl: row.imageUrl,
          tags: [],
          category: '',
          reason: '',
          picked: false,
          purchaseValue: row.purchaseValue,
          quantityValue: row.quantityValue,
          sales: row.sales,
        }))
        // Excel 里的图片现在就存下来
        await mkdir(imageDir(runId), { recursive: true })
        await runPool(rows, IMAGE_CONCURRENCY, async (row, i) => {
          if (!row.imageData) return
          const path = join(imageDir(runId), `${fresh[i].id}.jpg`)
          try {
            fresh[i].hash = (await saveThumbnail(row.imageData, path)).hash
            fresh[i].imagePath = path
          } catch { /* 坏图当作没图 */ }
        })
        added = fresh.length
        items = items.concat(fresh)
        refillReading = false
        this.items.set(runId, items)
        run.total = items.length
        await this.saveItems(runId)
        await this.saveRuns()
      }
      if (stopped()) throw new Error('CANCELLED')

      // 2. 免费预筛：硬条件 → 下载图片 → 同图合并
      run.status = 'filtering'
      run.stageText = '按单价、厂家预筛'
      const avoid = onTags(profile.tags, 'avoid')
      for (const item of items) {
        if (item.rejected && item.rejected !== 'duplicate' && item.rejected !== 'noimage') continue
        item.rejected = undefined
        if (profile.maxPrice && item.price !== undefined && item.price > profile.maxPrice) item.rejected = 'price'
        else if (factoryExcluded(item.factory, profile.excludeFactories)) item.rejected = 'factory'
        else if (avoid.some((word) => word.length >= 2 && item.title.includes(word))) item.rejected = 'avoid'
      }
      const needImage = items.filter((item) => !item.rejected && !item.imagePath && item.imageUrl)
      let downloaded = 0
      const credentials = run.source.kind === 'feishu' && needImage.length ? await this.feishuCredentials() : null
      await runPool(needImage, IMAGE_CONCURRENCY, async (item) => {
        try {
          // 飞书附件地址要带应用令牌；Excel 里的图片链接直接下载
          const data = credentials
            ? await downloadFeishuFile(credentials, item.imageUrl!)
            : await downloadImage(item.imageUrl!)
          const path = join(imageDir(runId), `${item.id}.jpg`)
          item.hash = (await saveThumbnail(data, path)).hash
          item.imagePath = path
        } catch { /* 下载失败当作没图 */ }
        downloaded += 1
        run.stageText = `下载商品图 ${downloaded}/${needImage.length}`
        this.scheduleSave(runId)
      }, stopped)
      if (stopped()) throw new Error('CANCELLED')
      for (const item of items) if (!item.rejected && !item.imagePath) item.rejected = 'noimage'
      run.groups = groupDuplicates(items)
      run.rejected = items.filter((item) => item.rejected).length
      run.toScore = items.filter((item) => !item.rejected).length
      run.scored = items.filter((item) => !item.rejected && item.scores).length
      await this.saveItems(runId)
      await this.saveRuns()

      // 3. AI 评分
      run.status = 'scoring'
      const target = await sourcingVisionTarget()
      run.model = effectiveModel(target)
      const pending = items.filter((item) => !item.rejected && !item.scores)
      const batches: SourcingItem[][] = []
      for (let i = 0; i < pending.length; i += SOURCING_SCORE_BATCH) batches.push(pending.slice(i, i + SOURCING_SCORE_BATCH))
      let failed = 0
      let lastError = ''
      run.stageText = `AI 评分 ${run.scored}/${run.toScore}`
      await runPool(batches, SCORE_CONCURRENCY, async (batch) => {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            run.aiCalls += 1
            const result = await scoreBatch(target, profile, batch.map((item) => ({ imagePath: item.imagePath!, title: item.title, price: item.price })))
            batch.forEach((item, i) => {
              const score = result.get(i)
              if (!score) return
              item.scores = { element: score.element, finesse: score.finesse, price: 0, unique: 0 }
              item.tags = score.tags
              item.category = score.category
              item.reason = score.reason
            })
            if (batch.every((item) => item.scores)) break
          } catch (error) {
            lastError = errorText(error)
          }
        }
        failed += batch.filter((item) => !item.scores).length
        run.scored = items.filter((item) => !item.rejected && item.scores).length
        run.model = effectiveModel(target)
        run.stageText = `AI 评分 ${run.scored}/${run.toScore}`
        // 边评边算总分，结果页能先看到
        finalizeScores(items, profile.maxPrice)
        this.scheduleSave(runId)
      }, stopped)
      if (stopped()) throw new Error('CANCELLED')

      finalizeScores(items, profile.maxPrice)
      run.picked = items.filter((item) => item.picked).length
      run.status = 'done'
      run.finishedAt = Date.now()
      run.stageText = failed ? `完成，${failed} 款评分失败，可点「继续」重试` : refill ? (added ? `完成，补读到 ${added} 款新货` : '完成，补读没有新货') : '完成'
      run.error = failed ? lastError : undefined
      if (failed && failed === run.toScore) {
        run.status = 'failed'
        run.stageText = 'AI 评分失败'
      }
    } catch (error) {
      const message = errorText(error)
      if (flag.paused) {
        // 换了人：停在这里，店主回来自动接着挑
        run.status = refillReading ? 'done' : 'cancelled'
        run.stageText = '电脑上换了账号，先停在这里，换回来自动接着挑'
      } else if (message === 'CANCELLED' && refillReading) {
        // 补读读到一半停下：原来的结果不动；读过的页 24 小时内再读免费
        run.status = 'done'
        run.stageText = '已停止补读，原来的结果还在'
      } else if (message === 'CANCELLED') {
        run.status = 'cancelled'
        run.stageText = '已停止，可点「继续」接着挑'
      } else if (refillReading) {
        run.status = 'done'
        run.stageText = '补读没成功，原来的结果还在'
        run.error = message
      } else {
        run.status = 'failed'
        run.stageText = '出错了'
        run.error = message === 'FEISHU_NOT_CONFIGURED' ? '还没设置飞书应用（App ID / App Secret）' : message
      }
    } finally {
      this.active.delete(runId)
      Object.assign(run, runDigest(this.items.get(runId) || []))
      await this.saveItems(runId).catch(() => undefined)
      await this.saveRuns().catch(() => undefined)
      const again = refillReading
      if (flag.paused) resumeWhenBack(() => (this.runs.includes(run) ? again ? this.refill(runId) : this.resume(runId) : undefined))
    }
  }

  // ===== 结果操作 =====

  private async mutate(runId: string, change: (items: SourcingItem[]) => void): Promise<SourcingRunDetail> {
    await this.ensureLoaded()
    const run = this.run(runId)
    const items = await this.loadItems(runId)
    change(items)
    run.picked = items.filter((item) => item.picked).length
    Object.assign(run, runDigest(items))
    await this.saveItems(runId)
    await this.saveRuns()
    return { run, items }
  }

  setPicked(runId: string, ids: string[], picked: boolean) {
    const wanted = new Set(ids)
    return this.mutate(runId, (items) => {
      for (const item of items) {
        if (!wanted.has(item.id) || item.rejected) continue
        item.picked = picked
        if (!picked) item.rank = undefined
      }
    })
  }

  pickTop(runId: string, n: number) {
    return this.mutate(runId, (items) => {
      pickTop(items, n)
      const ranked = items.filter((item) => item.rank).length
      markTop(items, ranked)
    })
  }

  markTop(runId: string, k: number) {
    return this.mutate(runId, (items) => markTop(items, k))
  }

  /** 导出用的图：本机只存了 400px（给 AI 评分用），所以重新取原图；取不到就用本机那张 */
  private async exportImages(run: SourcingRun, list: SourcingItem[]) {
    const images = new Map<string, Buffer>()
    const deadline = Date.now() + EXPORT_HD_MS
    if (list.length <= EXPORT_HD_LIMIT) {
      const credentials = run.source.kind === 'feishu' ? await this.feishuCredentials().catch(() => null) : null
      await runPool(list.filter((item) => item.imageUrl), EXPORT_HD_CONCURRENCY, async (item) => {
        try {
          const load = run.source.kind === 'feishu'
            ? credentials && downloadFeishuFile(credentials, item.imageUrl!)
            : downloadImage(item.imageUrl!, { full: true, timeoutMs: 8_000 })
          const image = load && await excelImage(await load)
          if (image) images.set(item.id, image)
        } catch { /* 用本机存的图 */ }
      }, () => Date.now() > deadline)
    }
    for (const item of list) {
      if (images.has(item.id) || !item.imagePath) continue
      const image = await excelImage(item.imagePath)
      if (image) images.set(item.id, image)
    }
    return images
  }

  /** 导出带图 Excel 到临时文件，返回路径（界面再弹「另存为」） */
  async exportExcel(runId: string): Promise<{ path: string; fileName: string; count: number }> {
    const { run, items } = await this.getRun(runId)
    const picked = items.filter((item) => item.picked)
    const list = sortByScore(picked.length ? picked : items.filter((item) => !item.rejected && item.score !== undefined))
    if (!list.length) throw new Error('还没有评分结果可以导出')
    const qty = run.profile.quantity
    const images = await this.exportImages(run, list)
    const rows = []
    for (const [index, item] of list.entries()) {
      rows.push({
        cells: [
          index + 1,
          '',
          item.rank ? `TOP${item.rank}` : '',
          item.category,
          item.title,
          item.factory,
          item.price ?? item.priceText,
          picked.length ? qty : '',
          picked.length && item.price !== undefined ? Math.round(item.price * qty * 100) / 100 : '',
          item.score ?? '',
          item.tags.join('、'),
          item.reason,
          item.url || '',
        ],
        image: images.get(item.id),
      })
    }
    const buffer = writeImageSheets([{
      name: picked.length ? '入选款' : '评分结果',
      header: ['序号', '图片', '最爆', '分类', '名称', '厂家', '单价', '数量', '小计', '评分', '命中标签', '理由', '链接'],
      widths: [6, 24, 7, 10, 36, 22, 8, 6, 8, 6, 20, 30, 40],
      rows,
      imageCol: 1,
      imagePx: 160,
    }])
    const dir = join(root(), 'exports')
    await mkdir(dir, { recursive: true })
    const fileName = `${run.name.replace(/[\\/:*?"<>|›]+/g, '_').replace(/\s+/g, '')}_${picked.length ? `入选${picked.length}款` : '评分结果'}.xlsx`
    const path = join(dir, `${runId}.xlsx`)
    await writeFile(path, buffer)
    return { path, fileName, count: list.length }
  }

  /** 回写飞书：入选款填数量和「是」；可选把本视图里其他填了「是」的取消 */
  async writeBack(input: SourcingWriteBackInput): Promise<SourcingWriteBackResult> {
    const { run, items } = await this.getRun(input.runId)
    if (run.source.kind !== 'feishu') throw new Error('只有飞书表格货源可以回写')
    const fields = run.source.fields
    if (!fields.purchase && !fields.quantity) throw new Error('货源里没有「数量」或「是否购买」列，无法回写')
    const credentials = await this.feishuCredentials()
    const table = await resolveFeishuTable(credentials, run.source.input)
    const fieldList = await listFeishuFields(credentials, table)
    const typeOf = (name: string) => fieldList.find((field) => field.field_name === name)?.type
    const value = input.purchaseValue.trim() || '是'
    const purchaseCell = () => {
      const type = typeOf(fields.purchase)
      return type === 4 ? [value] : type === 7 ? true : value
    }
    const quantityCell = () => (typeOf(fields.quantity) === 2 ? run.profile.quantity : String(run.profile.quantity))
    const picked = new Set(items.filter((item) => item.picked).map((item) => item.rowKey))
    if (!picked.size) throw new Error('还没有入选的款')
    const updates: Array<{ record_id: string; fields: Record<string, unknown> }> = []
    for (const rowKey of picked) {
      const cells: Record<string, unknown> = {}
      if (fields.quantity) cells[fields.quantity] = quantityCell()
      if (fields.purchase) cells[fields.purchase] = purchaseCell()
      updates.push({ record_id: rowKey, fields: cells })
    }
    let cleared = 0
    if (input.clearOthers && fields.purchase) {
      // 用最新数据判断：别人在飞书里刚改过的也算
      const records = await listFeishuRecords(credentials, table)
      for (const record of records) {
        if (picked.has(record.record_id)) continue
        const current = feishuText(record.fields[fields.purchase])
        if (current !== value && current !== 'true') continue
        const cells: Record<string, unknown> = { [fields.purchase]: null }
        if (fields.quantity) cells[fields.quantity] = null
        updates.push({ record_id: record.record_id, fields: cells })
        cleared += 1
      }
    }
    await updateFeishuRecords(credentials, table, updates)
    return { updated: picked.size, cleared }
  }

  /** 入选款放进「选品」：新建一个方案，入选款都作为候选、确定保留 */
  async addToResearch(runId: string): Promise<{ schemeId: string; count: number }> {
    const { run, items } = await this.getRun(runId)
    const picked = sortByScore(items.filter((item) => item.picked))
    if (!picked.length) throw new Error('还没有入选的款')
    const schemeId = await productResearchService.importSourcingPicks({
      name: `挑款：${run.name}`,
      need: `按爆款画像「${run.profile.name}」从 ${run.source.label} 挑出的 ${picked.length} 款`,
      items: picked.map((item, index) => ({
        id: `sourcing-${item.id}`,
        title: item.title || item.category || '未命名',
        priceText: item.priceText || (item.price !== undefined ? String(item.price) : ''),
        priceValue: item.price,
        shopName: item.factory,
        productUrl: item.url,
        imagePath: item.imagePath,
        rank: index + 1,
        category: item.category,
        sellingPoint: item.reason,
      })),
    })
    run.schemeCount = picked.length
    await this.saveRuns()
    return { schemeId, count: picked.length }
  }

  /** 开始前预估：按当前画像的硬条件免费预筛后大约要评多少款、调几次 AI（同图合并后还会更少） */
  async estimate(input: { source: SourcingSource; maxPrice?: number; excludeFactories: string[] }): Promise<{ total: number; afterFilter: number; aiCalls: number; data?: { calls: number; fen: number; points: number } }> {
    if (isApiSource(input.source.kind)) {
      // 不为估算多花钱：只用预览读过的第 1 页推算；每一项（每家店 / 每个关键词）各读前 limit 款
      const limit = Math.max(1, Math.floor(input.source.options?.limit || DEFAULT_API_LIMIT))
      const size = API_SOURCE_PAGE[input.source.kind]?.size || PAGE_SIZE_1688
      let total = 0
      let afterFilter = 0
      let calls = 0
      let readAny = false
      for (const entry of this.apiEntries(input.source)) {
        const cache = this.apiCache.get(apiKey(entry))
        const first = cache?.pages.get(1)
        if (!cache || !first || !first.rows.length) continue
        readAny = true
        const entryTotal = Math.min(TOTAL_API_LIMIT - total, first.hasNext ? Math.min(limit, cache.remoteTotal || limit) : Math.min(limit, first.rows.length))
        if (entryTotal <= 0) break
        const pass = first.rows.filter((row) => {
          const price = parsePrice(row.priceText)
          if (input.maxPrice && price !== undefined && price > input.maxPrice) return false
          return !factoryExcluded(row.factory, input.excludeFactories) && Boolean(row.imageUrl)
        }).length
        total += entryTotal
        afterFilter += Math.round((entryTotal * pass) / Math.max(1, first.rows.length))
        const pagesNeeded = Math.ceil(entryTotal / Math.max(size, first.rows.length))
        calls += Math.max(0, pagesNeeded - [...cache.pages.keys()].filter((page) => page <= pagesNeeded).length)
      }
      if (!readAny) throw new Error('请先点「读取」')
      const price = await this.pagePrice(input.source.kind, input.source.options?.mode)
      return { total, afterFilter, aiCalls: estimateAiCalls(afterFilter), data: { calls, fen: calls * price.fen, points: calls * price.points } }
    }
    const { rows } = await this.readSourceRows(input.source)
    const afterFilter = rows.filter((row) => {
      const price = parsePrice(row.priceText)
      if (input.maxPrice && price !== undefined && price > input.maxPrice) return false
      if (factoryExcluded(row.factory, input.excludeFactories)) return false
      return Boolean(row.imageUrl || row.imageData)
    }).length
    return { total: rows.length, afterFilter, aiCalls: estimateAiCalls(afterFilter) }
  }

  // ===== 爆款参考 & 数据费用 =====

  async trendSearch(input: { platform: SourcingTrendPlatform; keyword: string; region?: string; next?: Record<string, string> }) {
    return searchTrend(input)
  }

  /** 选中的爆款图下载到本机，返回路径（之后保存画像时会复制进画像目录） */
  async trendSamples(urls: string[]) {
    const dir = join(root(), 'trend-cache')
    await mkdir(dir, { recursive: true })
    const pathOf = (url: string) => join(dir, `${createHash('sha1').update(url).digest('hex').slice(0, 20)}.jpg`)
    const list = urls.slice(0, 20)
    await runPool(list, IMAGE_CONCURRENCY, async (url) => {
      const path = pathOf(url)
      if (existsSync(path)) return
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
        if (res.ok) await saveThumbnail(Buffer.from(await res.arrayBuffer()), path, 720)
      } catch { /* 下载失败就跳过这张 */ }
    })
    const paths = list.map(pathOf).filter((path) => existsSync(path))
    if (!paths.length) throw new Error('图片下载失败，请稍后再试')
    return paths
  }

  async dataUsage(): Promise<{ ready: boolean; loggedIn: boolean; local: Awaited<ReturnType<typeof justoneLocalUsage>>; account: Awaited<ReturnType<typeof justoneAccountUsage>>; pointsPerYuan: number; spentRuns: SourcingDataCost }> {
    await this.ensureLoaded()
    const [local, account, prices] = await Promise.all([justoneLocalUsage(), justoneAccountUsage(), justonePrices()])
    const spentRuns = this.runs.reduce((sum, run) => (run.dataCost ? addDataCost(sum, run.dataCost) : sum), emptyDataCost())
    return { ready: justoneReady(), loggedIn: account !== null, local, account, pointsPerYuan: prices.pointsPerYuan, spentRuns }
  }
}

export const sourcingPickService = new SourcingPickService()
