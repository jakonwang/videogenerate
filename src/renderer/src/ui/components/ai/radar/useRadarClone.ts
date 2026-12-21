import { ref } from 'vue'
import { useAiProducerStore } from '@/stores/aiProducer'
import { formatCount, radarAuthorName, radarMetricLabel, radarMetricValue, type RadarVideo } from '../../../../../../shared/competitorRadar'

/**
 * 竞品雷达里「一键复刻」：下载原视频（TikTok / 抖音 / 小红书都走视频解析下载），
 * 交给 AI 制片人照着结构复刻。盯账号的爆款和搜出来的视频共用。
 */
export function useRadarClone() {
  const ai = useAiProducerStore()
  const products = ref<Array<{ id: string; name: string; coverImagePath?: string }>>([])
  const productFor = ref<Record<string, string>>({})

  async function loadProducts() {
    try {
      products.value = ((await window.api.products.list()) as Array<{ id: string; name: string; coverImagePath?: string }>).map((item) => ({ id: item.id, name: item.name, coverImagePath: item.coverImagePath }))
    } catch {
      /* 商品列表可选 */
    }
  }

  /** multiple：盯账号的爆款才有（是它平时的几倍） */
  async function cloneIt(video: RadarVideo & { multiple?: number }) {
    const productId = productFor.value[video.id] || ''
    const downloaded = await window.api.contentHub.radarDownload(video.id)
    const productName = products.value.find((item) => item.id === productId)?.name || ''
    const who = radarAuthorName(video)
    const stat = `${radarMetricLabel(video)} ${formatCount(radarMetricValue(video))}${video.multiple ? `，是它平时的 ${video.multiple} 倍` : ''}`
    const head = `${video.multiple ? '竞品' : '搜到的爆款视频'} ${who}「${video.desc || video.id}」跑得很好（${stat}）。我已下载原视频（附件），`
    const prompt = productName ? `${head}请照着它的结构给商品「${productName}」复刻 3 条，做完送审。` : `${head}请照着它的结构复刻，先问我要换成哪个商品。`
    void ai.open({
      fresh: true,
      send: Boolean(productId),
      prompt,
      attachments: [{ id: `radar-${video.id}`, name: `${video.platform || 'tiktok'}-${video.id}.mp4`, path: downloaded.localVideoPath, mediaType: 'video' }],
      context: { ...(productId ? { productId } : {}), referenceVideoPath: downloaded.localVideoPath, quantity: 3 },
      ...(productId ? { plan: { intents: ['Intent.CommerceVideoCreate', 'Intent.ReviewSubmit'], summary: `复刻爆款 ${who} → 3 条 → 审核` } } : {}),
    } as any)
  }

  return { products, productFor, loadProducts, cloneIt }
}
