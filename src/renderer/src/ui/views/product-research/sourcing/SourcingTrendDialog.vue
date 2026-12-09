<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Coins, Flame, Loader2, Search, X } from 'lucide-vue-next'
import { SOURCING_TREND_PLATFORMS, type SourcingTrendItem, type SourcingTrendPlatform } from '../../../../../../shared/sourcingPick'

/** 从抖音电商 / TikTok Shop 按关键词抓销量高的款，勾选后作为爆款样图 */
const props = defineProps<{ open: boolean; room: number }>()
const emit = defineEmits<{ close: []; added: [paths: string[]]; spent: []; notify: [text: string, tone: 'info' | 'success' | 'error'] }>()

const REGIONS = [
  { code: 'VN', label: '越南' },
  { code: 'TH', label: '泰国' },
  { code: 'MY', label: '马来西亚' },
  { code: 'PH', label: '菲律宾' },
  { code: 'ID', label: '印尼' },
  { code: 'SG', label: '新加坡' },
  { code: 'US', label: '美国' },
  { code: 'GB', label: '英国' },
  { code: 'FR', label: '法国' },
]
const PAGE_FEN: Record<SourcingTrendPlatform, number> = { 'douyin-ec': 25, 'tiktok-shop': 10 }

// 默认 TikTok Shop 越南站：越南是主要市场；抖音电商搜索 2026-12-09 实测 JustOneAPI 一直返回 301 采集失败
const platform = ref<SourcingTrendPlatform>('tiktok-shop')
const region = ref('VN')
const keyword = ref('')
const items = ref<SourcingTrendItem[]>([])
const next = ref<Record<string, string> | undefined>()
const selected = ref<string[]>([])
const busy = ref<'' | 'search' | 'more' | 'add'>('')
const error = ref('')
const spent = ref({ fen: 0, points: 0, calls: 0, cached: 0 })
const searched = ref(false)

const sorted = computed(() => [...items.value].sort((a, b) => (b.sales ?? -1) - (a.sales ?? -1)))
const yuan = (fen: number) => `¥${(fen / 100).toFixed(2)}`
const salesText = (n?: number) => (n === undefined ? '—' : n >= 10000 ? `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}万` : String(n))
const errorText = (e: unknown) => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))

watch(() => props.open, (open) => {
  if (open) {
    error.value = ''
    selected.value = []
  }
})
watch([platform, region], () => {
  items.value = []
  next.value = undefined
  searched.value = false
  selected.value = []
})

async function search(more = false) {
  if (!keyword.value.trim()) {
    error.value = '请输入关键词'
    return
  }
  busy.value = more ? 'more' : 'search'
  error.value = ''
  try {
    const result = await window.api.sourcingPick.trendSearch({ platform: platform.value, keyword: keyword.value, region: region.value, next: more ? next.value : undefined })
    if (!more) {
      items.value = []
      selected.value = []
    }
    const seen = new Set(items.value.map((item) => item.id))
    items.value.push(...result.items.filter((item) => !seen.has(item.id)))
    next.value = result.next
    searched.value = true
    spent.value = {
      fen: spent.value.fen + result.cost.fen,
      points: spent.value.points + result.cost.points,
      calls: spent.value.calls + 1,
      cached: spent.value.cached + (result.cost.cached ? 1 : 0),
    }
    emit('spent')
  } catch (e) {
    error.value = errorText(e)
  } finally {
    busy.value = ''
  }
}

function toggle(item: SourcingTrendItem) {
  const index = selected.value.indexOf(item.id)
  if (index >= 0) selected.value.splice(index, 1)
  else if (selected.value.length < props.room) selected.value.push(item.id)
  else emit('notify', `样图最多再放 ${props.room} 张`, 'info')
}

function selectTop(n: number) {
  selected.value = sorted.value.filter((item) => item.imageUrl).slice(0, Math.min(n, props.room)).map((item) => item.id)
}

async function add() {
  const urls = selected.value.map((id) => items.value.find((item) => item.id === id)?.imageUrl).filter(Boolean) as string[]
  if (!urls.length) return
  busy.value = 'add'
  try {
    const paths = await window.api.sourcingPick.trendSamples(urls)
    emit('added', paths)
    emit('notify', `已加入 ${paths.length} 张爆款样图`, 'success')
    emit('close')
  } catch (e) {
    error.value = errorText(e)
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope prd-backdrop" @click.self="!busy && emit('close')">
      <div class="prd-dialog sp-trend" role="dialog" aria-modal="true" data-testid="sp-trend-dialog">
        <div class="prd-dialog__head">
          <div class="prd-dialog__title">
            <span class="prd-dialog__title-icon"><Flame :size="19" /></span>
            <div>
              <h2>从平台找爆款</h2>
              <p>按关键词搜，销量高的排前面；勾几张卖得最好的当爆款样图，AI 会照着它们去货源里挑。</p>
            </div>
          </div>
          <button class="prd-icon-btn" :disabled="!!busy" aria-label="关闭" @click="emit('close')"><X :size="16" /></button>
        </div>

        <div class="sp-trend__bar">
          <div class="sp-seg">
            <button v-for="item in SOURCING_TREND_PLATFORMS" :key="item.key" :class="{ 'is-on': platform === item.key }" :data-testid="`sp-trend-${item.key}`" @click="platform = item.key">{{ item.label }}</button>
          </div>
          <select v-if="platform === 'tiktok-shop'" v-model="region" class="prd-select" style="width: 110px" title="站点">
            <option v-for="r in REGIONS" :key="r.code" :value="r.code">{{ r.label }}</option>
          </select>
          <input v-model="keyword" class="prd-input" style="flex: 1" placeholder="关键词，如：戒指 女 开口" data-testid="sp-trend-keyword" @keydown.enter="search()" />
          <button class="prd-btn prd-btn--primary" :disabled="!!busy" data-testid="sp-trend-search" @click="search()">
            <Loader2 v-if="busy === 'search'" :size="14" class="prd-spin" /><Search v-else :size="14" />搜索
          </button>
        </div>
        <div class="sp-trend__meta">
          <span><Coins :size="13" />每页约 {{ yuan(PAGE_FEN[platform]) }}，24 小时内重复搜索免费</span>
          <span v-if="spent.calls" data-testid="sp-trend-spent">本次已花 <b>{{ yuan(spent.fen) }}</b>{{ spent.points ? ` · ${spent.points} 点` : '' }}{{ spent.cached ? ` · ${spent.cached} 次命中缓存` : '' }}</span>
        </div>

        <div class="prd-dialog__body sp-trend__body">
          <div v-if="error" class="sp-err" style="margin-bottom: 10px"><span>{{ error }}</span></div>
          <div v-if="!searched && !busy" class="sp-trend__empty">
            <Flame :size="28" />
            <p>输入你要卖的品类关键词，看看{{ platform === 'douyin-ec' ? '抖音电商' : 'TikTok Shop' }}上卖得最好的是哪些款</p>
          </div>
          <div v-else-if="busy === 'search'" class="sp-trend__empty"><Loader2 :size="26" class="prd-spin" /><p>正在搜索…</p></div>
          <div v-else-if="!sorted.length" class="sp-trend__empty"><p>没有搜到商品，换个关键词试试</p></div>
          <div v-else class="sp-trend__grid">
            <button
              v-for="(item, index) in sorted"
              :key="item.id"
              class="sp-trend__item"
              :class="{ 'is-on': selected.includes(item.id) }"
              data-testid="sp-trend-item"
              @click="toggle(item)"
            >
              <span class="sp-trend__img">
                <img v-if="item.imageUrl" :src="item.imageUrl" alt="" loading="lazy" referrerpolicy="no-referrer" />
                <span class="sp-trend__rank" :class="{ 'is-top': index < 3 }">{{ index + 1 }}</span>
                <span class="sp-trend__check"><Check :size="13" :stroke-width="3" /></span>
              </span>
              <span class="sp-trend__info">
                <span class="sp-trend__sales"><Flame :size="12" />{{ item.salesLabel }} {{ salesText(item.sales) }}</span>
                <b>{{ item.priceText || '—' }}</b>
                <span class="sp-trend__title" :title="item.title">{{ item.title }}</span>
                <small>{{ item.shop }}</small>
              </span>
            </button>
          </div>
          <div v-if="next && sorted.length" style="text-align: center; margin-top: 12px">
            <button class="prd-btn prd-btn--outline prd-btn--sm" :disabled="!!busy" @click="search(true)"><Loader2 v-if="busy === 'more'" :size="13" class="prd-spin" />再读一页（{{ yuan(PAGE_FEN[platform]) }}）</button>
          </div>
        </div>

        <div class="prd-dialog__foot">
          <div class="sp-trend__pick">
            <button class="prd-btn prd-btn--ghost prd-btn--sm" :disabled="!sorted.length" @click="selectTop(6)">选销量前 6</button>
            <span>已选 <b>{{ selected.length }}</b> 张 · 还能放 {{ room }} 张</span>
          </div>
          <div class="prd-dialog__foot-actions">
            <button class="prd-btn prd-btn--outline" :disabled="!!busy" @click="emit('close')">取消</button>
            <button class="prd-btn prd-btn--primary" :disabled="!selected.length || !!busy" data-testid="sp-trend-add" @click="add">
              <Loader2 v-if="busy === 'add'" :size="14" class="prd-spin" />加入爆款样图
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
