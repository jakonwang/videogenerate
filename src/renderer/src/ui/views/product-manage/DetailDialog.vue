<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import PageQueue from '../../components/PageQueue.vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Check, ChevronDown, FileText, Images, LoaderCircle, RotateCcw, Sparkles, Square, Undo2, X } from 'lucide-vue-next'
import type { ChangePlan, ChangePlanRow, ChangeSkip, DetailRow } from '../../../../../shared/storeEdits'
import { applyDetailRule, DETAIL_AI_BATCH, EMPTY_DETAIL_RULE, sameDetail, type DetailRule } from '../../../../../shared/storeDetails'
import { countText, hideBroken, messageOf } from './goods'

/** 改详情：先从店里一个个读出现在的文字，左边批量删改或让 AI 写，右边直接改。图片不动 */
const props = defineProps<{ ids: string[] }>()
const emit = defineEmits<{ close: []; started: [count: number] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.detail.${key}`, params)

const WAYS = ['ai', 'edit'] as const
/** 一次连店读这么多个，读到就先显示 */
const READ_STEP = 3
const dialog = ref<HTMLElement | null>(null)
const plan = ref<ChangePlan | null>(null)
const details = ref<Record<string, DetailRow>>({})
const reading = ref(false)
const way = ref<(typeof WAYS)[number]>('ai')
const rule = ref<DetailRule>({ ...EMPTY_DETAIL_RULE })
const want = ref('')
const ideas = ref<Record<string, { text: string; zh: string }>>({})
const own = ref<Record<string, string>>({})
const opened = ref(new Set<string>())
const writing = ref<{ done: number; total: number } | null>(null)
const confirmed = ref(false)
const busy = ref(false)
const error = ref('')
let opener: HTMLElement | null = null
let alive = true
let halted = false

const ready = computed(() => plan.value?.ready || [])
const skipped = computed(() => Object.entries(plan.value?.skipped || {}) as Array<[ChangeSkip, number]>)
const shopCount = computed(() => new Set(ready.value.map((row) => row.shopKey)).size)
const readCount = computed(() => ready.value.filter((row) => details.value[row.id]).length)
const unread = computed(() => ready.value.filter((row) => details.value[row.id]?.error).length)
const rows = computed(() => ready.value.map((row) => {
  const live = details.value[row.id]
  const loaded = live && !live.error ? live : undefined
  const idea = ideas.value[row.id]
  const text = own.value[row.id] ?? applyDetailRule(idea?.text ?? loaded?.text ?? '', rule.value)
  const changed = Boolean(loaded && !sameDetail(text, loaded.text))
  return { row, live, loaded, text, changed, zh: idea && sameDetail(text, idea.text) ? idea.zh : '', empty: changed && !text.trim() && !loaded!.images }
}))
const usable = computed(() => rows.value.filter((item) => item.changed && !item.empty))
const loadedRows = computed(() => rows.value.filter((item) => item.loaded))
const unwritten = computed(() => loadedRows.value.filter((item) => !ideas.value[item.row.id]))
const tryFirst = computed(() => Boolean(plan.value && !plan.value.tried && usable.value.length > 1))
/** 每个要读两次商品，大约 15 秒 */
const minutes = computed(() => {
  const perShop = new Map<string, number>()
  for (const { row } of usable.value) perShop.set(row.shopKey, (perShop.get(row.shopKey) || 0) + 1)
  return Math.max(1, Math.round((Math.max(0, ...perShop.values()) * 15) / 60))
})

watch([rule, ideas, own], () => { confirmed.value = false }, { deep: true })
async function read(list: ChangePlanRow[]) {
  if (reading.value) return
  reading.value = true
  try {
    for (const shopKey of new Set(list.map((row) => row.shopKey))) {
      const mine = list.filter((row) => row.shopKey === shopKey)
      for (let at = 0; at < mine.length && alive; at += READ_STEP) {
        const found = await window.api.storeEdits.readDetails(mine.slice(at, at + READ_STEP).map((row) => row.id))
        if (!alive) return
        details.value = { ...details.value, ...Object.fromEntries(found.map((item) => [item.id, item])) }
      }
    }
  } catch (cause) { if (alive) error.value = messageOf(cause) } finally { reading.value = false }
}
function again() {
  const list = ready.value.filter((row) => !details.value[row.id] || details.value[row.id].error)
  details.value = Object.fromEntries(Object.entries(details.value).filter(([, item]) => !item.error))
  error.value = ''
  void read(list)
}
onMounted(async () => {
  opener = document.activeElement as HTMLElement | null
  dialog.value?.focus()
  try {
    plan.value = await window.api.storeEdits.planChange({ ids: [...props.ids], kind: 'detail' })
    await read(plan.value.ready)
  } catch (cause) { error.value = messageOf(cause) }
})
onBeforeUnmount(() => { alive = false; opener?.focus?.() })

const without = <T,>(from: Record<string, T>, id: string) => Object.fromEntries(Object.entries(from).filter(([key]) => key !== id)) as Record<string, T>
function reset(id: string) {
  const text = details.value[id]?.text || ''
  ideas.value = without(ideas.value, id)
  // 左边还有规则在改它：记成「自己改的」，免得马上又变掉
  own.value = sameDetail(applyDetailRule(text, rule.value), text) ? without(own.value, id) : { ...own.value, [id]: text }
}
function toggle(id: string) {
  const next = new Set(opened.value)
  if (!next.delete(id)) next.add(id)
  opened.value = next
}
async function write() {
  if (writing.value) return
  const ids = (unwritten.value.length ? unwritten.value : loadedRows.value).map((item) => item.row.id)
  error.value = ''
  halted = false
  writing.value = { done: 0, total: ids.length }
  try {
    for (let at = 0; at < ids.length && alive && !halted; at += DETAIL_AI_BATCH) {
      const part = ids.slice(at, at + DETAIL_AI_BATCH)
      const found = await window.api.storeEdits.rewriteDetails({ ids: part, want: want.value.trim() })
      if (!alive) return
      ideas.value = { ...ideas.value, ...Object.fromEntries(found.map((item) => [item.id, { text: item.text, zh: item.zh }])) }
      for (const item of found) own.value = without(own.value, item.id)
      writing.value = { done: at + part.length, total: ids.length }
    }
  } catch (cause) { if (alive) error.value = messageOf(cause) } finally { writing.value = null }
}
async function go(count: number) {
  if (busy.value || !confirmed.value || !usable.value.length) return
  busy.value = true
  error.value = ''
  try {
    const result = await window.api.storeEdits.changeDetails({ items: usable.value.slice(0, count).map((item) => ({ id: item.row.id, from: item.loaded!.html, text: item.text })) })
    emit('started', result.count)
  } catch (cause) { error.value = messageOf(cause) } finally { busy.value = false }
}
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section ref="dialog" class="vg-dialog vg-dialog--wide cd td" role="dialog" aria-modal="true" aria-labelledby="detail-title" tabindex="-1" data-testid="detail-dialog">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><FileText :size="26" /></span><div><h2 id="detail-title">{{ t('listing.goods.change.title.detail') }}</h2><p>{{ k('hint') }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="t('listing.goods.cancel')" @click="emit('close')"><X :size="20" /></button>
      </header>

      <div class="vg-dialog__body">
        <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
        <div class="cd__cols">
          <form class="cd__form" @submit.prevent>
            <div class="cd__tabs" role="radiogroup" :aria-label="t('listing.goods.change.title.detail')">
              <button v-for="item in WAYS" :key="item" type="button" role="radio" :aria-checked="way === item" :class="{ 'is-on': way === item }" :data-testid="`detail-${item}`" @click="way = item">{{ k(`way.${item}`) }}</button>
            </div>
            <template v-if="way === 'edit'">
              <label class="vg-field"><span class="vg-field__label">{{ t('listing.goods.retitle.find') }}</span><input v-model="rule.find" class="vg-input" type="text" data-testid="detail-find" /></label>
              <label class="vg-field"><span class="vg-field__label">{{ t('listing.goods.retitle.replace') }}</span><input v-model="rule.replace" class="vg-input" type="text" :placeholder="t('listing.goods.retitle.replaceHint')" data-testid="detail-replace" /></label>
              <label class="vg-field"><span class="vg-field__label">{{ k('top') }}</span><textarea v-model="rule.top" class="vg-input td__want" rows="2" data-testid="detail-top" /></label>
              <label class="vg-field"><span class="vg-field__label">{{ k('bottom') }}</span><textarea v-model="rule.bottom" class="vg-input td__want" rows="3" :placeholder="k('bottomHint')" data-testid="detail-bottom" /></label>
            </template>
            <template v-else>
              <label class="vg-field"><span class="vg-field__label">{{ t('listing.goods.retitle.want') }}</span><textarea v-model="want" class="vg-input td__want" rows="3" maxlength="200" :placeholder="t('listing.goods.retitle.wantHint')" data-testid="detail-want" /></label>
              <button v-if="writing" type="button" class="vg-btn" @click="halted = true"><LoaderCircle :size="14" class="vg-spin" />{{ t('listing.goods.retitle.writing', { done: writing.done, total: writing.total }) }}<Square :size="11" /></button>
              <button v-else type="button" class="vg-btn" :disabled="!loadedRows.length || reading" v-need="['products','spendPoints']" data-testid="detail-write" @click="write"><Sparkles :size="14" />{{ k(unwritten.length ? 'write' : 'rewrite', { count: countText(unwritten.length || loadedRows.length, locale) }) }}</button>
              <p class="cd__note">{{ k('aiTip') }}</p>
            </template>
          </form>

          <div class="cd__goods">
            <h3>{{ !plan ? '' : !ready.length ? k('none') : reading ? '' : t('listing.goods.change.ready', { count: countText(ready.length, locale) }) }}<PageQueue v-if="plan && ready.length && reading" name="store-read" @cancel="emit('close')">{{ k('reading', { done: readCount, total: ready.length }) }}</PageQueue></h3>
            <ul v-if="ready.length" data-testid="detail-list">
              <li v-for="item in rows" :key="item.row.id" class="td__item">
                <img v-if="item.row.thumb" :src="item.row.thumb" alt="" loading="lazy" @error="hideBroken" />
                <div>
                  <small class="td__old" :title="item.row.title">{{ shopCount > 1 ? `${item.row.shopName} · ` : '' }}{{ item.row.title }}</small>
                  <p v-if="!item.live" class="dd__wait"><LoaderCircle v-if="reading" :size="14" class="vg-spin" />{{ k('waiting') }}</p>
                  <p v-else-if="item.live.error" class="dd__wait is-bad">{{ item.live.error }}</p>
                  <template v-else>
                    <textarea class="vg-input" spellcheck="false" :class="{ 'is-changed': item.changed, 'is-bad': item.empty }" :rows="ready.length === 1 ? 14 : 6" :value="item.text" :placeholder="k('noText')" :aria-label="t('listing.goods.change.title.detail')" data-testid="detail-own" @input="own = { ...own, [item.row.id]: ($event.target as HTMLTextAreaElement).value }" />
                    <small v-if="item.zh" class="dd__zh">{{ item.zh }}</small>
                    <small class="dd__foot"><span v-if="item.empty" class="is-bad">{{ k('empty') }}</span><span v-else><Images :size="13" />{{ item.live.images ? k('images', { count: item.live.images }) : k('noImages') }}</span><button v-if="item.changed && item.live.text" type="button" :aria-expanded="opened.has(item.row.id)" data-testid="detail-old" @click="toggle(item.row.id)"><ChevronDown :size="13" :class="{ 'is-open': opened.has(item.row.id) }" />{{ k('old') }}</button></small>
                    <p v-if="item.changed && opened.has(item.row.id)" class="dd__old">{{ item.live.text }}</p>
                  </template>
                </div>
                <button type="button" class="cd__open" :class="{ 'is-off': !item.changed }" :disabled="!item.changed" :title="k('reset')" :aria-label="k('reset')" data-testid="detail-reset" @click="reset(item.row.id)"><Undo2 :size="15" /></button>
              </li>
            </ul>
            <p v-if="unread && !reading" class="cd__note is-warn" data-testid="detail-unread"><AlertTriangle :size="14" />{{ k('unread', { count: countText(unread, locale) }) }}<button type="button" class="dd__again" @click="again"><RotateCcw :size="13" />{{ t('listing.goods.rec.retry') }}</button></p>
            <p v-if="skipped.length" class="cd__note" data-testid="detail-skipped"><AlertTriangle :size="14" />{{ skipped.map(([reason, count]) => t(`listing.goods.change.skip.${reason}`, { count: countText(count, locale) })).join('；') }}</p>
          </div>
        </div>
      </div>

      <footer class="vg-dialog__foot">
        <button type="button" class="cd__confirm" role="checkbox" :aria-checked="confirmed" :disabled="!usable.length || Boolean(writing)" data-testid="detail-confirm" @click="confirmed = !confirmed"><i :class="{ 'is-on': confirmed }"><Check :size="13" /></i><span><b>{{ k('confirm') }}</b><small>{{ t('listing.goods.change.time', { count: minutes }) }}</small></span></button>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ t('listing.goods.cancel') }}</button>
          <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': !tryFirst }" :disabled="!confirmed || !usable.length || busy || Boolean(writing)" v-need="['products','editShopProducts']" data-testid="detail-all" @click="go(usable.length)">{{ usable.length > 1 ? t('listing.goods.change.all.price', { count: countText(usable.length, locale) }) : t('listing.goods.change.title.detail') }}</button>
          <button v-if="tryFirst" type="button" class="vg-btn vg-btn--primary" :disabled="!confirmed || busy || Boolean(writing)" v-need="['products','editShopProducts']" data-testid="detail-first" @click="go(1)">{{ t('listing.goods.change.first') }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped src="./change-dialog.css"></style>
<style scoped src="./text-dialog.css"></style>
<style scoped>
.td .cd__goods > ul > li { contain-intrinsic-size: auto 220px; }
.dd__wait { display: flex; align-items: center; gap: 8px; min-height: 40px; margin: 0; color: var(--theme-text-muted); font-size: 13px; }
.dd__wait.is-bad, .td .dd__foot .is-bad { color: var(--theme-danger-text); }
.dd__foot { display: flex; justify-content: space-between; gap: 12px; }
.dd__foot span, .dd__foot button, .dd__again { display: inline-flex; align-items: center; gap: 5px; }
.dd__foot button, .dd__again { padding: 0; border: 0; background: none; color: var(--theme-text-secondary); font: inherit; cursor: pointer; }
.dd__again { color: var(--theme-control-selected-text); white-space: nowrap; }
.dd__again svg { margin: 0; }
.dd__foot button:hover { color: var(--theme-text); }
.dd__foot .is-open { transform: rotate(180deg); }
.dd__old { margin: 0; padding: 9px 11px; border-radius: 8px; background: var(--theme-panel-soft); color: var(--theme-text-secondary); font-size: 13px; line-height: 1.6; white-space: pre-line; }
</style>
