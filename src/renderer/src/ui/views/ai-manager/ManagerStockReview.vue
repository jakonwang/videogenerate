<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { AlertCircle, ArrowLeft, ArrowRight, Check, Eye, Image as ImageIcon, Images, Loader2, X, ZoomIn } from 'lucide-vue-next'
import { localMediaUrl } from '@/lib/localMedia'
import { plainReason, type useStockPanel } from './useStockPanel'

/** 等你看的图：左边真货、右边 AI 图，一次一组；一组里每张都选了就自动交、换下一组 */
const props = defineProps<{ stock: ReturnType<typeof useStockPanel> }>()
const { t } = useI18n()
const k = (key: string, values?: Record<string, unknown>) => t(`aiManager.stock.${key}`, values || {})
const { panel, busy, judge } = props.stock

const waiting = computed(() => panel.value?.waiting || [])
const currentId = ref('')
/** 刷新回来顺序变了也不换掉正在看的这一组 */
const group = computed(() => waiting.value.find((item) => item.groupId === currentId.value) || waiting.value[0])
watch(() => group.value?.groupId || '', (id) => { currentId.value = id; index.value = 0; failed.value = null }, { flush: 'sync' })

const index = ref(0)
const image = computed(() => group.value?.images[index.value] || group.value?.images[0])
/** 选过的按图记着：没交上去也还在 */
const choices = reactive(new Map<string, boolean>())
const keyOf = (groupId: string, imageId: string) => `${groupId}|${imageId}`
const choiceOf = (imageId?: string) => (group.value && imageId ? choices.get(keyOf(group.value.groupId, imageId)) : undefined)
const failed = ref<{ reason: string } | null>(null)
const sending = computed(() => Boolean(group.value && busy.value === group.value.groupId))

/** 图还没出来、打不开时不能说「一样」 */
const shown = reactive(new Set<string>())
const broken = reactive(new Set<string>())
const canPass = computed(() => Boolean(image.value && shown.has(image.value.path) && !broken.has(image.value.path)))

const card = ref<HTMLElement | null>(null)
const dialog = ref<HTMLElement | null>(null)
/** 选完按钮会变样，把焦点放回整块，左右键才接得上 */
const refocus = () => void nextTick(() => (zoom.value ? dialog.value : card.value)?.focus({ preventScroll: true }))

function choose(same: boolean) {
  const now = group.value
  const pic = image.value
  if (!now || !pic || busy.value || (same && !canPass.value)) return
  choices.set(keyOf(now.groupId, pic.id), same)
  failed.value = null
  const next = now.images.findIndex((item) => !choices.has(keyOf(now.groupId, item.id)))
  if (next >= 0) { index.value = next; refocus() } else void submit()
}
async function submit() {
  const now = group.value
  if (!now || busy.value) return
  failed.value = null
  const images = Object.fromEntries(now.images.map((item) => [item.id, choices.get(keyOf(now.groupId, item.id)) === true]))
  try {
    if (!(await judge({ groupId: now.groupId, images }))) return
    for (const item of now.images) choices.delete(keyOf(now.groupId, item.id))
    if (!waiting.value.length) zoom.value = false
  } catch (cause) {
    failed.value = { reason: plainReason(cause) }
  }
  refocus()
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && zoom.value) { event.preventDefault(); closeZoom(); return }
  if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  // 按住不放不算，免得一口气把后面几组都选了
  if (!event.repeat) choose(event.key === 'ArrowRight')
}

// 从设置里点「去看看」过来：直接停在这一块，键盘马上能用
const route = useRoute()
onMounted(() => {
  if (!route.query.look || !card.value) return
  card.value.scrollIntoView({ block: 'center' })
  card.value.focus({ preventScroll: true })
})

/* 放大比：点一下图放大，鼠标移到哪看哪 */
const zoom = ref(false)
const near = reactive({ real: false, ai: false })
const at = reactive({ real: '50% 50%', ai: '50% 50%' })
type Side = 'real' | 'ai'
function openZoom() { zoom.value = true; near.real = near.ai = false; refocus() }
function closeZoom() { zoom.value = false; refocus() }
function follow(side: Side, event: PointerEvent | MouseEvent) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const part = (value: number, size: number) => Math.round(Math.min(1, Math.max(0, value / size)) * 100)
  at[side] = `${part(event.clientX - box.left, box.width)}% ${part(event.clientY - box.top, box.height)}%`
}
function toggleNear(side: Side, event: MouseEvent) { near[side] = !near[side]; follow(side, event) }
watch(() => image.value?.path, () => { near.ai = false })
watch(() => group.value?.productId, () => { near.real = false })
watch(group, (now) => { if (!now) zoom.value = false })

const sides = computed(() => [
  { key: 'real' as Side, title: k('real'), path: group.value?.productImage },
  { key: 'ai' as Side, title: k('ai'), path: image.value?.path },
])
</script>

<template>
  <section v-if="panel && !panel.needsYou" class="vg-card aim-look aim-look--line" data-testid="ai-manager-stock-auto"><Images :size="16" /><span>{{ k('auto') }}</span></section>
  <section v-else-if="panel && !group" class="vg-card aim-look aim-look--line" data-testid="ai-manager-stock-empty"><Images :size="16" /><b>{{ k('title') }}</b><span>{{ k('empty') }}</span></section>
  <section v-else-if="panel && group && image" ref="card" class="vg-card aim-look" tabindex="-1" :aria-label="k('title')" data-testid="ai-manager-stock-review" @keydown="onKey">
    <header>
      <h3><Images :size="16" /> {{ k('title') }}</h3>
      <span class="aim-look__left" aria-live="polite" data-testid="ai-manager-stock-left">{{ k('left', { count: waiting.length }) }}</span>
    </header>
    <div class="aim-look__body">
      <figure v-for="side in sides" :key="side.key">
        <figcaption>{{ side.title }}</figcaption>
        <button type="button" class="aim-look__pic" :disabled="!side.path || broken.has(side.path)" :aria-label="`${side.title} · ${k('zoom')}`" :data-testid="`ai-manager-stock-pic-${side.key}`" @click="openZoom">
          <img v-if="side.path && !broken.has(side.path)" :key="side.path" :src="localMediaUrl(side.path, { width: 480 })" :alt="side.title" draggable="false" @load="shown.add(side.path)" @error="broken.add(side.path)" />
          <span v-else class="aim-look__none"><ImageIcon :size="22" />{{ side.key === 'real' ? k('noReal') : k('noImage') }}</span>
          <i v-if="side.path && !broken.has(side.path)" class="aim-look__zoom"><ZoomIn :size="16" /></i>
        </button>
      </figure>
      <div class="aim-look__side">
        <div class="aim-look__name"><b :title="group.productName">{{ group.productName || group.productId }}</b><small>{{ k('ask') }}</small></div>
        <div v-if="group.images.length > 1" class="aim-look__tabs" role="group" :aria-label="k('ai')">
          <button v-for="(item, i) in group.images" :key="item.id" type="button" class="vg-chip" :class="{ 'is-active': item.id === image.id }" :aria-pressed="item.id === image.id" :data-testid="`ai-manager-stock-tab-${i}`" @click="index = i">{{ k('nth', { n: i + 1 }) }}<Check v-if="choiceOf(item.id) === true" :size="14" :aria-label="k('same')" /><X v-else-if="choiceOf(item.id) === false" :size="14" :aria-label="k('different')" /></button>
        </div>
        <div v-if="image.doubt" class="vg-notice vg-notice--warning" data-testid="ai-manager-stock-doubt"><Eye :size="16" /><span>{{ k('doubt', { text: image.doubt }) }}</span></div>
        <div v-if="failed" class="vg-notice vg-notice--danger aim-look__failed" role="alert" data-testid="ai-manager-stock-failed"><AlertCircle :size="16" /><span>{{ k('failed') }}<template v-if="failed.reason"> {{ failed.reason }}</template></span><button type="button" class="vg-btn vg-btn--xs" @click="submit">{{ k('retry') }}</button></div>
        <div class="aim-look__acts">
          <button type="button" class="vg-btn" :class="{ 'is-active': choiceOf(image.id) === false }" :disabled="Boolean(busy)" data-testid="ai-manager-stock-no" @click="choose(false)"><X :size="16" /> {{ k('different') }}</button>
          <button type="button" class="vg-btn vg-btn--primary" :disabled="Boolean(busy) || !canPass" data-testid="ai-manager-stock-yes" @click="choose(true)"><Loader2 v-if="sending" :size="16" class="vg-spin" /><Check v-else :size="16" /> {{ k('same') }}</button>
        </div>
        <small class="aim-look__keys"><span><ArrowLeft :size="14" />{{ k('different') }}</span><span><ArrowRight :size="14" />{{ k('same') }}</span><span>{{ k('keys') }}</span></small>
      </div>
    </div>

    <Teleport to="body">
      <div v-if="zoom" class="vg-scope vg-backdrop" @click.self="closeZoom">
        <section ref="dialog" class="vg-dialog vg-dialog--xl aim-zoom" role="dialog" aria-modal="true" aria-labelledby="aim-zoom-title" tabindex="-1" data-testid="ai-manager-stock-zoom" @keydown="onKey">
          <header class="vg-dialog__head">
            <div class="vg-dialog__title">
              <span class="vg-dialog__title-icon"><ZoomIn /></span>
              <div>
                <h2 id="aim-zoom-title" :title="group.productName">{{ group.productName || group.productId }}</h2>
                <p>{{ k('left', { count: waiting.length }) }}<template v-if="group.images.length > 1"> · {{ k('nth', { n: group.images.indexOf(image) + 1 }) }}</template> · {{ k('zoomHint') }}</p>
              </div>
            </div>
            <button type="button" class="vg-icon-btn" :aria-label="t('common.close')" @click="closeZoom"><X :size="20" /></button>
          </header>
          <div class="vg-dialog__body">
            <div v-if="image.doubt" class="vg-notice vg-notice--warning"><Eye :size="16" /><span>{{ k('doubt', { text: image.doubt }) }}</span></div>
            <div v-if="failed" class="vg-notice vg-notice--danger aim-look__failed" role="alert"><AlertCircle :size="16" /><span>{{ k('failed') }}<template v-if="failed.reason"> {{ failed.reason }}</template></span><button type="button" class="vg-btn vg-btn--xs" @click="submit">{{ k('retry') }}</button></div>
            <div class="aim-zoom__pair">
              <figure v-for="side in sides" :key="side.key">
                <figcaption>{{ side.title }}</figcaption>
                <div class="aim-zoom__pic" :class="{ 'is-near': near[side.key] }" :data-testid="`ai-manager-stock-zoom-${side.key}`" @click="side.path && toggleNear(side.key, $event)" @pointermove="near[side.key] && follow(side.key, $event)">
                  <img v-if="side.path && !broken.has(side.path)" :key="side.path" :src="localMediaUrl(side.path)" :alt="side.title" draggable="false" :style="{ transformOrigin: at[side.key] }" @load="shown.add(side.path)" @error="broken.add(side.path)" />
                  <span v-else class="aim-look__none"><ImageIcon :size="22" />{{ side.key === 'real' ? k('noReal') : k('noImage') }}</span>
                </div>
              </figure>
            </div>
          </div>
          <footer class="vg-dialog__foot">
            <div class="vg-dialog__foot-actions">
              <button type="button" class="vg-btn" :class="{ 'is-active': choiceOf(image.id) === false }" :disabled="Boolean(busy)" data-testid="ai-manager-stock-zoom-no" @click="choose(false)"><X :size="16" /> {{ k('different') }}</button>
              <button type="button" class="vg-btn vg-btn--primary" :disabled="Boolean(busy) || !canPass" data-testid="ai-manager-stock-zoom-yes" @click="choose(true)"><Loader2 v-if="sending" :size="16" class="vg-spin" /><Check v-else :size="16" /> {{ k('same') }}</button>
            </div>
          </footer>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.aim-look { display: flex; flex-direction: column; gap: 12px; min-width: 0; padding: 12px 16px 16px; outline: none; }
.aim-look:focus-visible { outline: 2px solid var(--km-focus); outline-offset: 2px; }
.aim-look--line { flex-flow: row wrap; align-items: center; gap: 4px 10px; padding: 12px 16px; font-size: 13px; color: var(--km-muted); }
.aim-look--line b { font-weight: 600; color: var(--km-text); }
.aim-look--line svg, .aim-look h3 svg { flex: none; color: var(--km-brand-text); }
.aim-look > header { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 12px; }
.aim-look h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 600; color: var(--km-text); }
.aim-look__left { font-size: 13px; color: var(--km-muted); font-variant-numeric: tabular-nums; }
.aim-look__body { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(280px, 1fr); gap: 16px; }
.aim-look figure, .aim-zoom figure { display: flex; flex-direction: column; gap: 6px; min-width: 0; margin: 0; }
.aim-look figcaption, .aim-zoom figcaption { font-size: 13px; font-weight: 500; color: var(--km-body); }
.aim-look__pic { position: relative; display: grid; place-items: center; width: 100%; height: 340px; padding: 0; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-canvas); cursor: zoom-in; }
.aim-look__pic:disabled { cursor: default; }
.aim-look__pic:focus-visible { outline: 2px solid var(--km-focus); outline-offset: 2px; }
.aim-look__pic img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.aim-look__zoom { position: absolute; right: 8px; bottom: 8px; display: grid; place-items: center; width: 28px; height: 28px; border-radius: var(--km-radius-sm); background: var(--km-panel); color: var(--km-text); }
.aim-look__none { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 12px; font-size: 13px; text-align: center; color: var(--km-muted); }
.aim-look__side { display: flex; flex-direction: column; gap: 12px; min-width: 0; padding-top: 26px; }
.aim-look__name b { display: -webkit-box; overflow: hidden; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; color: var(--km-text); -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.aim-look small { font-size: 12px; color: var(--km-muted); }
.aim-look__tabs, .aim-look__acts { display: flex; flex-wrap: wrap; gap: 8px; }
.aim-look__acts { margin-top: auto; }
.aim-look__acts .vg-btn { flex: 1 1 130px; }
.aim-look .vg-notice span, .aim-zoom .vg-notice span { min-width: 0; overflow-wrap: anywhere; }
.aim-look__failed { align-items: center; }
.aim-look__failed span { flex: 1; }
.aim-look__failed .vg-btn { flex: none; }
.aim-look__keys { display: flex; flex-wrap: wrap; gap: 2px 12px; line-height: 1.5; }
.aim-look__keys span { display: inline-flex; align-items: center; gap: 4px; }
.aim-zoom { outline: none; }
.aim-zoom__pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.aim-zoom__pic { position: relative; display: grid; place-items: center; height: min(62vh, 640px); overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-canvas); cursor: zoom-in; }
.aim-zoom__pic.is-near { cursor: zoom-out; touch-action: none; }
.aim-zoom__pic img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; user-select: none; }
.aim-zoom__pic.is-near img { transform: scale(3); }
@media (max-width: 1100px) {
  .aim-look__body { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .aim-look__side { grid-column: 1 / -1; padding-top: 0; }
}
@media (max-width: 700px) {
  .aim-look__body, .aim-zoom__pair { gap: 8px; }
  .aim-look__pic { height: 240px; }
  .aim-zoom__pic { height: 46vh; }
  .aim-look__keys { display: none; }
  .aim-zoom .vg-dialog__foot-actions { flex: 1; }
  .aim-zoom .vg-dialog__foot-actions .vg-btn { flex: 1; height: auto; min-height: var(--km-control-md); }
}
</style>
