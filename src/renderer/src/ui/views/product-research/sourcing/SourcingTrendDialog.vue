<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { ut } from '@/lib/uiText'
import { computed, ref, watch } from 'vue'
import { Check, Coins, Flame, ImageOff, Loader2, Search, X } from 'lucide-vue-next'
import { SOURCING_TREND_PLATFORMS, trendPlatformInfo, type SourcingTrendItem, type SourcingTrendPlatform } from '../../../../../../shared/sourcingPick'

/** 从 TikTok Shop / 淘宝 / 小红书 / 抖音电商 / AliExpress / 亚马逊按关键词抓销量高的款，勾选后作为爆款样图 */
const props = defineProps<{ open: boolean; room: number }>()
const emit = defineEmits<{ close: []; added: [paths: string[]]; spent: []; notify: [text: string, tone: 'info' | 'success' | 'error'] }>()

// 默认 TikTok Shop 越南站：越南是主要市场；抖音电商搜索 2026-12-09 实测 JustOneAPI 一直返回 301 采集失败
const platform = ref<SourcingTrendPlatform>('tiktok-shop')
const region = ref('VN')
const info = computed(() => trendPlatformInfo(platform.value))
const keyword = ref('')
const items = ref<SourcingTrendItem[]>([])
const next = ref<Record<string, string> | undefined>()
const selected = ref<string[]>([])
const busy = ref<'' | 'search' | 'more' | 'add'>('')
const error = ref('')
const spent = ref({ fen: 0, points: 0, calls: 0, cached: 0 })
const searched = ref(false)
const moreNote = ref('')
/** 每款正在用第几个图片地址；-1 表示全部打不开 */
const imageTry = ref<Record<string, number>>({})

const imageCandidates = (item: SourcingTrendItem) => [item.imageUrl, ...(item.imageFallbacks || [])].filter(Boolean)
function imageOf(item: SourcingTrendItem) {
  const index = imageTry.value[item.id] ?? 0
  return index < 0 ? '' : imageCandidates(item)[index] || ''
}
function imageFailed(item: SourcingTrendItem) {
  const index = (imageTry.value[item.id] ?? 0) + 1
  imageTry.value[item.id] = index < imageCandidates(item).length ? index : -1
}

const sorted = computed(() => [...items.value].sort((a, b) => (b.sales ?? -1) - (a.sales ?? -1)))
const yuan = (fen: number) => `¥${(fen / 100).toFixed(2)}`
const salesText = (n?: number) => (n === undefined ? '—' : n >= 10000 ? ut('k_605a26fe2e82', [(n / 10000).toFixed(n >= 100000 ? 0 : 1)]) : String(n))
const errorText = (e: unknown) => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))

watch(() => props.open, (open) => {
  if (open) {
    error.value = ''
    selected.value = []
  }
})
watch(platform, () => {
  region.value = info.value.regions?.[0]?.code || ''
})
watch([platform, region], () => {
  items.value = []
  next.value = undefined
  searched.value = false
  selected.value = []
  moreNote.value = ''
})

async function search(more = false) {
  if (!keyword.value.trim()) {
    error.value = ut('k_a1c921462b1e')
    return
  }
  busy.value = more ? 'more' : 'search'
  error.value = ''
  moreNote.value = ''
  try {
    const result = await window.api.sourcingPick.trendSearch({ platform: platform.value, keyword: keyword.value, region: region.value, next: more && next.value ? { ...next.value } : undefined })
    if (!more) {
      items.value = []
      selected.value = []
    }
    const seen = new Set(items.value.map((item) => item.id))
    const fresh = result.items.filter((item) => !seen.has(item.id))
    items.value.push(...fresh)
    next.value = result.next
    if (more) moreNote.value = fresh.length ? `新读到 ${fresh.length} 款，已按销量重新排好` : result.next ? '这一页都是看过的款，可以再读一页' : '没有更多商品了'
    searched.value = true
    spent.value = {
      fen: spent.value.fen + result.cost.fen,
      points: spent.value.points + result.cost.points,
      calls: spent.value.calls + 1,
      cached: spent.value.cached + (result.cost.cached ? 1 : 0),
    }
    emit('spent')
  } catch (e) {
    // 翻页时报错框在列表顶部看不到，就近显示在按钮下面
    if (more) moreNote.value = `再读一页失败：${errorText(e)}`
    else error.value = errorText(e)
  } finally {
    busy.value = ''
  }
}

function toggle(item: SourcingTrendItem) {
  const index = selected.value.indexOf(item.id)
  if (index >= 0) selected.value.splice(index, 1)
  else if (selected.value.length < props.room) selected.value.push(item.id)
  else emit('notify', ut('k_672f485c3d6a', [props.room]), 'info')
}

function selectTop(n: number) {
  selected.value = sorted.value.filter((item) => imageOf(item)).slice(0, Math.min(n, props.room)).map((item) => item.id)
}

async function add() {
  const urls = selected.value.map((id) => {
    const item = items.value.find((entry) => entry.id === id)
    return item ? imageOf(item) : ''
  }).filter(Boolean)
  if (!urls.length) return
  busy.value = 'add'
  try {
    const paths = await window.api.sourcingPick.trendSamples(urls)
    emit('added', paths)
    emit('notify', ut('k_06871d72bc51', [paths.length]), 'success')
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
              <h2>{{ ut('k_99973498533d') }}</h2>
              <p>{{ ut('k_437fb97b5eca') }}</p>
            </div>
          </div>
          <button class="prd-icon-btn" :disabled="!!busy" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="16" /></button>
        </div>

        <div class="sp-trend__platforms">
          <div class="sp-seg">
            <button v-for="item in SOURCING_TREND_PLATFORMS" :key="item.key" :class="{ 'is-on': platform === item.key }" :title="item.hint" :data-testid="`sp-trend-${item.key}`" @click="platform = item.key">{{ item.label }}</button>
          </div>
          <span class="sp-trend__hint">{{ info.hint }}</span>
        </div>
        <div class="sp-trend__bar">
          <select v-if="info.regions" v-model="region" class="prd-select" style="width: 110px" :title="ut('k_619bc67325a4')" data-testid="sp-trend-region">
            <option v-for="r in info.regions" :key="r.code" :value="r.code">{{ r.label }}</option>
          </select>
          <input v-model="keyword" class="prd-input" style="flex: 1" :placeholder="ut('k_e8999e0f8958')" data-testid="sp-trend-keyword" @keydown.enter="search()" />
          <button class="prd-btn prd-btn--primary" :disabled="!!busy" data-testid="sp-trend-search" v-need="['research', 'spendPoints']" @click="search()">
            <Loader2 v-if="busy === 'search'" :size="14" class="prd-spin" /><Search v-else :size="14" />{{ ut('k_f04090805c6e') }}
          </button>
        </div>
        <div class="sp-trend__meta">
          <span><Coins :size="13" />{{ ut('k_3e77a0b10242', [yuan(info.pageFen)]) }}</span>
          <span v-if="spent.calls" data-testid="sp-trend-spent">{{ ut('k_4f352dbe1dbd') }} <b>{{ yuan(spent.fen) }}</b>{{ spent.points ? ut('k_d4577b557817', [spent.points]) : '' }}{{ spent.cached ? ut('k_60a2e95773fa', [spent.cached]) : '' }}</span>
        </div>

        <div class="prd-dialog__body sp-trend__body">
          <div v-if="error" class="sp-err" style="margin-bottom: 10px"><span>{{ error }}</span></div>
          <div v-if="!searched && !busy" class="sp-trend__empty">
            <Flame :size="28" />
            <p>{{ ut('k_f979e9899859', [info.label, info.regions ? ut('k_5649e1032dfe') : '']) }}</p>
          </div>
          <div v-else-if="busy === 'search'" class="sp-trend__empty"><Loader2 :size="26" class="prd-spin" /><p>{{ ut('k_455d8705421a') }}</p></div>
          <div v-else-if="!sorted.length" class="sp-trend__empty"><p>{{ ut('k_1ff7b3466ad5') }}</p></div>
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
                <img v-if="imageOf(item)" :key="imageOf(item)" :src="imageOf(item)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="imageFailed(item)" />
                <span v-else class="sp-trend__noimg"><ImageOff :size="22" />{{ ut('k_d5c38c2a15c6') }}</span>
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
          <div v-if="sorted.length && (next || moreNote)" style="text-align: center; margin-top: 12px">
            <button v-if="next" class="prd-btn prd-btn--outline prd-btn--sm" :disabled="!!busy" data-testid="sp-trend-more" v-need="['research', 'spendPoints']" @click="search(true)"><Loader2 v-if="busy === 'more'" :size="13" class="prd-spin" />{{ busy === 'more' ? ut('k_fcabadb2a772') : ut('k_f3a0231d5034', [yuan(info.pageFen)]) }}</button>
            <p v-if="moreNote" :class="{ 'sp-err': moreNote.startsWith('再读一页失败') }" style="margin: 8px auto 0; font-size: 12px; opacity: 0.85; justify-content: center" data-testid="sp-trend-more-note">{{ moreNote }}</p>
          </div>
        </div>

        <div class="prd-dialog__foot">
          <div class="sp-trend__pick">
            <button class="prd-btn prd-btn--ghost prd-btn--sm" :disabled="!sorted.length" @click="selectTop(6)">{{ ut('k_404f93ffb0ce') }}</button>
            <span>{{ ut('k_f24ddc2bef8f') }} <b>{{ selected.length }}</b> {{ ut('k_834e86b93f2b', [room]) }}</span>
          </div>
          <div class="prd-dialog__foot-actions">
            <button class="prd-btn prd-btn--outline" :disabled="!!busy" @click="emit('close')">{{ ut('k_4d0b4688c787') }}</button>
            <button class="prd-btn prd-btn--primary" :disabled="!selected.length || !!busy" data-testid="sp-trend-add" @click="add">
              <Loader2 v-if="busy === 'add'" :size="14" class="prd-spin" />{{ ut('k_148ad32fd8e5') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
