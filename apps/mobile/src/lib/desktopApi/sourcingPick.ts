/**
 * 网页版的按爆款挑货源：电脑端「选品 → 按爆款挑货源」页面在网页上原样显示，
 * window.api.sourcingPick 的调用交给**服务器引擎**执行（services/cloud/src/cloneEngine.ts 总是转给引擎），
 * 跑的是电脑端同一套读货源、预筛、AI 评分代码；电商数据走云端数据网关，按次扣点。
 *
 * - 爆款画像经云端和电脑端互通（cloud-sync 的 sourcing-profiles）；挑款记录各自一份
 * - 选图 / 拖图 / 选 Excel：上传到云端（cloudfile:），引擎用的时候自动下载；拖进来的图在用到时才上传
 * - 「导入选品方案」：方案建在网页的选品方案里（云同步记录），图片由引擎传到云端
 * - 结果里的图片是引擎里的路径，页面的 vg:// 地址由 localMedia 替身请引擎传到云端再显示
 */
import { cloudFileRef } from '@shared/cloud/relay'
import { SYNC_COLLECTIONS } from '@shared/cloud/sync'
import type { SyncPrResult, SyncResearchScheme } from '@shared/cloud/research'
import type { ProductResearchScheme } from '@shared/productResearch'
import { sortByScore, type SourcingItem, type SourcingRun, type SourcingSource } from '@shared/sourcingPick'
import type { DesktopApi } from './contract'
import { cloud } from '../session'
import { saveRecord } from '../sync'
import { cloudFileIdOf, fileNameOf } from './files'

type SourcingPick = DesktopApi['sourcingPick']

const engine = <T>(method: string, args: unknown[]) => cloud.relay.call<T>('sourcingPick', method, args, 'server')

/** 拖进来的图 / 表（blob: 临时路径）先传到云端；引擎里的路径、已经是 cloudfile 的原样 */
async function toCloud(path: string) {
  const value = String(path || '')
  if (!value.startsWith('blob:')) return value
  return cloudFileRef(await cloudFileIdOf(value), fileNameOf(value))
}
const sourceToCloud = async (source: SourcingSource) => (source ? { ...source, input: await toCloud(source.input) } : source)

/** 引擎里的图片传到云端，拿 fileId（方案里的商品图用） */
async function publish(path?: string) {
  if (!path) return undefined
  try {
    const result = await cloud.relay.call<{ fileId: string }>('media', 'publish', [{ path }])
    return result?.fileId
  } catch {
    return undefined
  }
}

/** 和电脑端 productResearchService.importSourcingPicks 一样的方案，建在网页的选品方案里 */
async function addToResearch(runId: string) {
  const { run, items } = await engine<{ run: SourcingRun; items: SourcingItem[] }>('getRun', [runId])
  const picked = sortByScore(items.filter((item) => item.picked))
  if (!picked.length) throw new Error('还没有入选的款')
  const schemeId = globalThis.crypto.randomUUID()
  const ts = Date.now()
  const taskId = `sourcing-${schemeId}`
  const resultIds: string[] = []
  for (const [index, item] of picked.entries()) {
    const id = `sourcing-${item.id}-${schemeId.slice(0, 8)}`
    const imageFileId = await publish(item.imagePath)
    const result: SyncPrResult = {
      id, taskId, schemeId, keyword: '按爆款挑货源', source: '1688', currency: 'CNY',
      title: item.title || item.category || '未命名',
      priceText: item.priceText || (item.price !== undefined ? String(item.price) : ''),
      priceValue: item.price, salesText: '', shopName: item.factory, productUrl: item.url,
      rank: index + 1, capturedAt: ts, confidence: 0.9,
      ...(imageFileId ? { imageFileId } : {}),
    }
    await saveRecord<SyncPrResult>(SYNC_COLLECTIONS.prResults, id, result)
    resultIds.push(id)
  }
  const scheme: ProductResearchScheme = {
    id: schemeId, name: `挑款：${run.name}`.slice(0, 60), need: `按爆款画像「${run.profile.name}」从 ${run.source.label} 挑出的 ${picked.length} 款`,
    market: '', status: 'active', sopStage: 3, keywordCount: 0, resultCount: picked.length, candidateCount: picked.length, createdAt: ts, updatedAt: ts,
  }
  await saveRecord<SyncResearchScheme>(SYNC_COLLECTIONS.prSchemes, schemeId, {
    scheme,
    state: {
      keywords: [],
      candidateIds: resultIds,
      productEdits: resultIds.map((resultId, index) => ({ resultId, kept: true, category: picked[index]!.category, targetPrice: picked[index]!.priceText, sellingPoint: picked[index]!.reason })),
      liveTestRecords: [],
    },
  })
  return { schemeId, count: picked.length }
}

const pass = <K extends keyof SourcingPick>(method: K) => ((...args: unknown[]) => engine(method, args)) as SourcingPick[K]

const WEB_FEIGUA = { loggedIn: false, checkedAt: 0, error: '飞瓜搜索要用你电脑上登录的飞瓜，请在电脑端读取' }
const WEB_CHANMAMA = { loggedIn: false, checkedAt: 0, error: '蝉妈妈搜索要用你电脑上登录的蝉妈妈，请在电脑端读取' }

export const sourcingPickWeb = {
  getSettings: pass('getSettings'),
  saveSettings: pass('saveSettings'),
  listProfiles: pass('listProfiles'),
  saveProfile: (async (input) => engine('saveProfile', [{ ...input, sampleImages: await Promise.all((input?.sampleImages ?? []).map(toCloud)) }])) as SourcingPick['saveProfile'],
  deleteProfile: pass('deleteProfile'),
  extractTags: (async (input) => engine('extractTags', [{ ...input, sampleImages: await Promise.all((input?.sampleImages ?? []).map(toCloud)) }])) as SourcingPick['extractTags'],
  previewSource: (async (input) => engine('previewSource', [{ ...input, input: await toCloud(input?.input) }])) as SourcingPick['previewSource'],
  estimate: (async (input) => engine('estimate', [{ ...input, source: await sourceToCloud(input?.source) }])) as SourcingPick['estimate'],
  trendSearch: pass('trendSearch'),
  trendSamples: pass('trendSamples'),
  dataUsage: pass('dataUsage'),
  listRuns: pass('listRuns'),
  getRun: pass('getRun'),
  start: (async (input) => engine('start', [{ ...input, source: await sourceToCloud(input?.source) }])) as SourcingPick['start'],
  resume: pass('resume'),
  refill: pass('refill'),
  cancel: pass('cancel'),
  // 飞瓜搜索要用电脑上登录的飞瓜，网页上不能读
  feiguaStatus: (async () => WEB_FEIGUA) as SourcingPick['feiguaStatus'],
  checkFeigua: (async () => WEB_FEIGUA) as SourcingPick['checkFeigua'],
  openFeiguaLogin: (async () => { throw new Error(WEB_FEIGUA.error) }) as SourcingPick['openFeiguaLogin'],
  chanmamaStatus: (async () => WEB_CHANMAMA) as SourcingPick['chanmamaStatus'],
  checkChanmama: (async () => WEB_CHANMAMA) as SourcingPick['checkChanmama'],
  openChanmamaLogin: (async () => { throw new Error(WEB_CHANMAMA.error) }) as SourcingPick['openChanmamaLogin'],
  importChanmamaCookies: (async () => { throw new Error(WEB_CHANMAMA.error) }) as SourcingPick['importChanmamaCookies'],
  renameRun: pass('renameRun'),
  removeRun: pass('removeRun'),
  setPicked: pass('setPicked'),
  pickTop: pass('pickTop'),
  markTop: pass('markTop'),
  exportExcel: pass('exportExcel'),
  writeBack: pass('writeBack'),
  addToResearch: addToResearch as SourcingPick['addToResearch'],
} satisfies SourcingPick
