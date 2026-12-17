<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ArrowRight, Check, Compass, Loader2, Plus, RefreshCw, Save, X } from 'lucide-vue-next'
import { formatBig, type BattleProduct, type BattleRun } from '../../../../../../shared/shopBattle'
import {
  directionCostCap, draftFromDirection, DIRECTION_MAX_SAMPLES, DIRECTION_SOURCES,
  type BattleDirection, type BattleDirectionDraft,
} from '../../../../../../shared/shopBattleDirection'
import { SOURCING_TAG_GROUPS, type SourcingRun, type SourcingTagGroupKey } from '../../../../../../shared/sourcingPick'
import SbNum from './SbNum.vue'

/** 选好方向，带去挑货源要用的东西 */
export type DirectionGo = { profileId: string; draft: BattleDirectionDraft; direction: BattleDirection }

const props = defineProps<{ run: BattleRun }>()
const emit = defineEmits<{
  notify: [text: string, tone: 'info' | 'success' | 'error']
  updated: [run: BattleRun]
  go: [payload: DirectionGo]
}>()

const api = window.api.shopBattle
const canSource = Boolean(window.api.sourcingPick)
const SHOP_COLORS = ['var(--theme-accent)', 'var(--prd-blue)', 'var(--prd-amber)', 'var(--prd-violet)', 'var(--prd-red)']
const CONFIDENCE_WIDTH: Record<string, number> = { 高: 84, 中: 60, 待验证: 40 }
const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const plan = computed(() => props.run.direction)
const directions = computed(() => plan.value?.directions ?? [])
const selectedId = ref(plan.value?.chosen?.directionId || directions.value[0]?.id || '')
const selected = computed(() => directions.value.find((item) => item.id === selectedId.value))
/** 每个方向各自的改动：在 A、B 之间来回切不会丢 */
const drafts = reactive<Record<string, BattleDirectionDraft>>({})
const making = ref(false)
const saving = ref<'' | 'save' | 'go'>('')
const adding = ref<SourcingTagGroupKey | ''>('')
const newTag = ref('')
const sourcingRuns = ref<SourcingRun[]>([])

function draftOf(id: string): BattleDirectionDraft | undefined {
  if (drafts[id]) return drafts[id]
  const direction = directions.value.find((item) => item.id === id)
  if (!direction) return undefined
  const chosen = plan.value?.chosen
  drafts[id] = chosen?.directionId === id ? JSON.parse(JSON.stringify(chosen)) : draftFromDirection(direction)
  return drafts[id]
}
const draft = computed(() => (selectedId.value ? draftOf(selectedId.value) : undefined))

// 重新整理后方向换了：之前的改动作废
watch(() => plan.value?.createdAt, () => {
  for (const key of Object.keys(drafts)) delete drafts[key]
  if (!directions.value.some((item) => item.id === selectedId.value)) selectedId.value = plan.value?.chosen?.directionId || directions.value[0]?.id || ''
})

/** 参考图候选：所有分析完成的店的热销款，已勾选的排前面 */
const products = computed(() => {
  const list: Array<BattleProduct & { color: string; shop: string }> = []
  const seen = new Set<string>()
  props.run.shops.forEach((shop, index) => {
    if (shop.status !== 'done') return
    for (const product of shop.products ?? []) {
      if (!product.cover || seen.has(product.id)) continue
      seen.add(product.id)
      list.push({ ...product, color: SHOP_COLORS[index % SHOP_COLORS.length], shop: shop.name })
    }
  })
  const picked = new Set(draft.value?.sampleIds ?? [])
  return list.sort((a, b) => Number(picked.has(b.id)) - Number(picked.has(a.id)) || b.soldTotal - a.soldTotal)
})

function toggleSample(id: string) {
  const current = draft.value
  if (!current) return
  const index = current.sampleIds.indexOf(id)
  if (index >= 0) current.sampleIds.splice(index, 1)
  else if (current.sampleIds.length >= DIRECTION_MAX_SAMPLES) emit('notify', `参考图最多 ${DIRECTION_MAX_SAMPLES} 张`, 'error')
  else current.sampleIds.push(id)
}

function addTag(group: SourcingTagGroupKey) {
  const label = newTag.value.trim().slice(0, 24)
  const current = draft.value
  if (current && label && !current.tags[group].some((tag) => tag.label === label)) current.tags[group].push({ label, on: true })
  newTag.value = ''
  adding.value = ''
}

// ===== 价格：越南盾这类大面额货币按「万」输入 =====
const currency = computed(() => plan.value?.currency || '')
const big = computed(() => ['VND', 'IDR', 'KRW'].includes(currency.value))
const unitName = computed(() => ({ VND: '盾', IDR: '印尼盾', KRW: '韩元', THB: '泰铢', MYR: '林吉特', PHP: '比索', SGD: '新元', USD: '美元', GBP: '英镑' } as Record<string, string>)[currency.value] || currency.value)
const unit = computed(() => (big.value ? `万${unitName.value}` : unitName.value))
const scale = computed(() => (big.value ? 10_000 : 1))
const shown = (value: number) => (value ? String(Math.round((value / scale.value) * 100) / 100) : '')
const priceText = (direction: { priceLow: number; priceHigh: number }) => {
  if (!direction.priceLow) return '—'
  const low = shown(direction.priceLow)
  const high = shown(direction.priceHigh)
  return low === high ? `${low} ${unit.value}` : `${low}–${high} ${unit.value}`
}
function setPrice(key: 'priceLow' | 'priceHigh', raw: string) {
  if (draft.value) draft.value[key] = Math.max(0, Math.round((Number(raw) || 0) * scale.value))
}
const pct = (value: number) => String(Math.round(value * 100))
function setRatio(key: 'fees' | 'margin', raw: string) {
  if (draft.value) draft.value[key] = Math.min(0.9, Math.max(0, (Number(raw) || 0) / 100))
}
const costOf = (input: { priceLow: number; fees: number; margin: number }) => directionCostCap({ priceLow: input.priceLow, cnyRate: plan.value?.cnyRate || 0, fees: input.fees, margin: input.margin })
const cost = computed(() => (draft.value ? costOf(draft.value) : { priceCny: 0, cap: 0 }))
/** 卡片上的建议进价：按默认费用和毛利 */
const cardCap = (direction: BattleDirection) => costOf({ ...draftFromDirection(direction), ...(drafts[direction.id] || {}) }).cap

// ===== 挑货源记录（从这次竞店分析带过去的） =====
async function loadSourcingRuns() {
  if (!canSource) return
  try {
    sourcingRuns.value = (await window.api.sourcingPick.listRuns()).filter((item) => item.origin?.runId === props.run.id)
  } catch {
    sourcingRuns.value = []
  }
}
const historyOf = (directionId: string) => {
  const list = sourcingRuns.value.filter((item) => item.origin?.directionId === directionId)
  return { runs: list.length, picked: list.reduce((sum, item) => sum + (item.picked || 0), 0), scheme: list.reduce((sum, item) => sum + (item.schemeCount || 0), 0) }
}
const history = computed(() => historyOf(selectedId.value))

const chosenHere = computed(() => plan.value?.chosen?.directionId === selectedId.value ? plan.value?.chosen : undefined)
const savedText = computed(() => {
  const chosen = chosenHere.value
  if (!chosen) return ''
  const minutes = Math.max(0, Math.round((Date.now() - chosen.savedAt) / 60_000))
  return `已存成选品画像 · ${minutes < 1 ? '刚刚' : minutes < 60 ? `${minutes} 分钟前` : new Date(chosen.savedAt).toLocaleString()}`
})

async function make() {
  making.value = true
  try {
    const run = await api.makeDirections(props.run.id)
    emit('updated', run)
    emit('notify', '已整理出可做的方向', 'success')
  } catch (error) {
    emit('notify', message(error), 'error')
  } finally {
    making.value = false
  }
}

async function save(go: boolean) {
  const current = draft.value
  const direction = selected.value
  if (!current || !direction) return
  if (!current.priceLow) {
    emit('notify', '先填目标售价，才能算出进价上限', 'error')
    return
  }
  saving.value = go ? 'go' : 'save'
  try {
    const result = await api.useDirection(props.run.id, JSON.parse(JSON.stringify(current)))
    emit('updated', result.run)
    if (go) emit('go', { profileId: result.profileId, draft: JSON.parse(JSON.stringify(current)), direction })
    else emit('notify', `方向 ${direction.id} 已存成选品画像，挑货源时可以直接选它`, 'success')
  } catch (error) {
    emit('notify', message(error), 'error')
  } finally {
    saving.value = ''
  }
}

const tagCount = (group: SourcingTagGroupKey) => draft.value?.tags[group].filter((tag) => tag.on).length ?? 0
onMounted(loadSourcingRuns)
</script>

<template>
  <div id="sb-direction" class="sbr sbd-root" data-testid="sb-direction">
    <div class="sbd-sec">
      <div>
        <h2>定方向：你从哪儿切进去</h2>
        <p>AI 从「没人做透的空位」和{{ run.shops.length > 1 ? '几家店' : '这家店' }}的爆款里整理出 3 个可做的方向。选一个，改改细节，就能直接去挑货源。</p>
      </div>
      <button v-if="directions.length" class="prd-btn prd-btn--ghost prd-btn--sm" :disabled="making" data-testid="sb-direction-remake" @click="make">
        <Loader2 v-if="making" :size="14" class="prd-spin" /><RefreshCw v-else :size="14" />重新整理
      </button>
    </div>

    <!-- 还没有方向：旧记录、或整理失败 -->
    <div v-if="!directions.length" class="sbr-card sbd-empty">
      <span class="sbd-empty__ico"><Compass :size="22" /></span>
      <div>
        <b>{{ run.directionError ? '方向没整理出来' : '还没整理方向' }}</b>
        <small>{{ run.directionError || '根据报告和对比结论，整理出 3 个可做的方向（调用一次 AI）' }}</small>
      </div>
      <button class="prd-btn prd-btn--primary" :disabled="making" data-testid="sb-direction-make" @click="make">
        <Loader2 v-if="making" :size="14" class="prd-spin" /><Compass v-else :size="14" />{{ making ? 'AI 正在整理…' : '整理可做的方向' }}
      </button>
    </div>

    <template v-else>
      <!-- 3 个候选方向 -->
      <div class="sbd-dirs" role="radiogroup">
        <button
          v-for="(direction, index) in directions"
          :key="direction.id"
          class="sbd-dir"
          :class="{ 'is-on': direction.id === selectedId }"
          role="radio"
          :aria-checked="direction.id === selectedId"
          data-testid="sb-direction-card"
          @click="selectedId = direction.id"
        >
          <span class="sbd-dir__top">
            <span class="sbd-dir__rk">{{ index === 0 ? '推荐 · ' : '' }}方向 {{ direction.id }}</span>
            <span v-if="plan?.chosen?.directionId === direction.id" class="sbd-dir__used"><Check :size="12" :stroke-width="3" />已选</span>
            <i class="sbd-radio" />
          </span>
          <b class="sbd-dir__title">{{ direction.title }}</b>
          <span class="sbd-dir__why">{{ direction.why }}</span>
          <span class="sbd-dir__kv">
            <span><small>目标售价</small><b class="sb-num">{{ priceText(drafts[direction.id] || direction) }}</b></span>
            <span><small>建议进价上限</small><b class="sb-num">{{ cardCap(direction) ? `¥ ${cardCap(direction)}` : '—' }}</b></span>
          </span>
          <span v-if="direction.evidence.length" class="sbd-dir__ev"><em v-for="item in direction.evidence" :key="item">{{ item }}</em></span>
          <span class="sbd-dir__score">
            <small>把握</small>
            <span class="sbd-meter"><i :style="{ width: `${CONFIDENCE_WIDTH[direction.confidence] || 50}%` }" /></span>
            <small :class="{ 'is-high': direction.confidence === '高' }">{{ direction.confidence }}</small>
          </span>
        </button>
      </div>

      <!-- 改细节 -->
      <section v-if="selected && draft" class="sbr-card sbd-edit" data-testid="sb-direction-edit">
        <div class="sbr-card__head">
          <h3>方向 {{ selected.id }} · {{ selected.title }}</h3>
          <small class="sp-muted">这些会存成一个「选品画像」，以后挑货源随时能再用</small>
        </div>
        <div class="sbd-edit__grid">
          <div class="sbd-edit__main">
            <div class="sbd-lb"><span>参考爆款图 · 从{{ run.shops.length > 1 ? '几家店' : '这家店' }}的热销款里勾选（最多 {{ DIRECTION_MAX_SAMPLES }} 张）</span><span>已选 {{ draft.sampleIds.length }} 张</span></div>
            <div class="sbd-imgs">
              <button
                v-for="product in products"
                :key="product.id"
                class="sbd-img"
                :class="{ 'is-on': draft.sampleIds.includes(product.id) }"
                :title="`${product.shop}：${product.title}`"
                data-testid="sb-direction-sample"
                @click="toggleSample(product.id)"
              >
                <img :src="product.cover" alt="" referrerpolicy="no-referrer" loading="lazy" />
                <i class="sbd-img__who" :style="{ background: product.color }" />
                <span class="sbd-img__ck"><Check v-if="draft.sampleIds.includes(product.id)" :size="12" :stroke-width="3.5" /></span>
                <em>{{ formatBig(product.soldTotal) }} 件</em>
              </button>
            </div>

            <div class="sbd-lb" style="margin-top: 16px"><span>款式标签 · AI 从对比结论和样图里提炼，点一下关掉</span></div>
            <div class="sbd-tags">
              <div v-for="group in SOURCING_TAG_GROUPS" :key="group.key" class="sbd-tg">
                <small>{{ group.label }}<i v-if="tagCount(group.key)">{{ tagCount(group.key) }}</i></small>
                <div>
                  <button
                    v-for="tag in draft.tags[group.key]"
                    :key="tag.label"
                    class="sbd-chip"
                    :class="{ 'is-off': !tag.on, 'is-no': group.key === 'avoid' }"
                    @click="tag.on = !tag.on"
                  >{{ tag.label }}</button>
                  <span v-if="adding === group.key" class="sbd-chip sbd-chip--input">
                    <input v-model="newTag" :placeholder="`加一个${group.label}`" maxlength="24" @keydown.enter="addTag(group.key)" @keydown.esc="adding = ''" @blur="addTag(group.key)" />
                    <X :size="12" @mousedown.prevent="adding = ''" />
                  </span>
                  <button v-else class="sbd-chip sbd-chip--add" @click="adding = group.key; newTag = ''"><Plus :size="12" />添加</button>
                </div>
              </div>
            </div>
          </div>

          <aside class="sbd-side">
            <div class="sbd-row">
              <small>目标售价</small>
              <span class="sbd-range">
                <input :value="shown(draft.priceLow)" inputmode="decimal" data-testid="sb-direction-low" @change="setPrice('priceLow', ($event.target as HTMLInputElement).value)" />
                <i>–</i>
                <input :value="shown(draft.priceHigh)" inputmode="decimal" @change="setPrice('priceHigh', ($event.target as HTMLInputElement).value)" />
                <em>{{ unit }}</em>
              </span>
            </div>
            <div class="sbd-row sbd-row--cap">
              <small>建议进价上限</small>
              <b data-testid="sb-direction-cap"><SbNum :text="cost.cap ? `${cost.cap} 元` : '—'" /></b>
            </div>
            <div class="sbd-calc">
              按售价 {{ shown(draft.priceLow) || '—' }} {{ unit }} ≈ ¥{{ cost.priceCny }}，扣掉佣金运费杂费
              <input :value="pct(draft.fees)" inputmode="numeric" @change="setRatio('fees', ($event.target as HTMLInputElement).value)" />%、留毛利
              <input :value="pct(draft.margin)" inputmode="numeric" @change="setRatio('margin', ($event.target as HTMLInputElement).value)" />%
            </div>
            <div class="sbd-row">
              <small>每款采购数量</small>
              <input v-model.number="draft.quantity" class="sbd-num" inputmode="numeric" />
            </div>
            <div class="sbd-lb" style="margin-top: 14px"><span>去哪儿找货</span></div>
            <div class="sbd-srcs">
              <button v-for="item in DIRECTION_SOURCES" :key="item.value" :class="{ 'is-on': draft.source === item.value }" @click="draft.source = item.value">{{ item.label }}</button>
            </div>
            <template v-if="draft.source === '1688search'">
              <div class="sbd-lb" style="margin-top: 14px"><span>1688 搜索词</span></div>
              <input v-model="draft.keyword" class="sbd-input" maxlength="40" placeholder="比如：饰品礼盒套装 项链手链" data-testid="sb-direction-keyword" />
            </template>
            <p v-else class="sbd-hint">到挑货源页再选{{ DIRECTION_SOURCES.find((item) => item.value === draft!.source)?.label }}</p>
          </aside>
        </div>
      </section>

      <!-- 带去挑货源 -->
      <div class="sbd-cta">
        <div class="sbd-flow">
          <span class="is-now">竞店拆解 · 定方向</span><ArrowRight :size="14" />
          <span>爆款找货（自动评分）</span><ArrowRight :size="14" />
          <span>加入选品方案</span><ArrowRight :size="14" />
          <span>一键上新 / 做素材</span>
        </div>
        <div class="sbd-cta__r">
          <small v-if="history.runs" class="sbd-hist" data-testid="sb-direction-history">已挑货源 {{ history.runs }} 次 · 选出 <b>{{ history.picked }}</b> 款<template v-if="history.scheme"> · 进选品方案 <b>{{ history.scheme }}</b> 款</template></small>
          <small v-else-if="savedText" class="sbd-hist">{{ savedText }}</small>
          <button class="prd-btn prd-btn--ghost" :disabled="!!saving" data-testid="sb-direction-save" @click="save(false)">
            <Loader2 v-if="saving === 'save'" :size="14" class="prd-spin" /><Save v-else :size="14" />只保存方向
          </button>
          <button v-if="canSource" class="prd-btn prd-btn--primary sbd-go" :disabled="!!saving" data-testid="sb-direction-go" @click="save(true)">
            <Loader2 v-if="saving === 'go'" :size="15" class="prd-spin" />按这个方向挑货源<ArrowRight :size="15" />
          </button>
        </div>
      </div>
    </template>
  </div>
</template>
