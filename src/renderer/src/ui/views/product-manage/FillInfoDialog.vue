<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import PageQueue from '../../components/PageQueue.vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Check, ClipboardCheck, LoaderCircle, X } from 'lucide-vue-next'
import { INFO_KEYS, INFO_MAX_LENGTH, type InfoChoices, type InfoKey, type InfoPlan, type InfoSkip, type InfoValues } from '../../../../../shared/storeEdits'
import { countText, hideBroken, messageOf } from './goods'

/** 批量补必填资料：内容由用户填、用户确认；第一次用建议先补 1 个 */
const props = defineProps<{ ids: string[] }>()
const emit = defineEmits<{ close: []; started: [count: number] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.${key}`, params)

const dialog = ref<HTMLElement | null>(null)
const plan = ref<InfoPlan | null>(null)
const choices = ref<InfoChoices | null>(null)
const values = ref<InfoValues>({ origin: '', company: '', address: '' })
const overwrite = ref(false)
const confirmed = ref(false)
const busy = ref(false)
const error = ref('')
const choicesError = ref('')
let alive = true
let opener: HTMLElement | null = null

async function loadPlan() {
  error.value = ''
  try {
    plan.value = await window.api.storeEdits.planInfo({ ids: [...props.ids], overwrite: overwrite.value })
  } catch (cause) { error.value = messageOf(cause) }
}
async function loadChoices() {
  const first = plan.value?.ready[0]
  if (!first || choices.value) return
  choicesError.value = ''
  try {
    const found = await window.api.storeEdits.infoChoices({ id: first.id, lang: locale.value.slice(0, 2) })
    if (!alive) return
    choices.value = found
    // 先填好这个店用得最多的一套，用户看过再确认
    if (found.used[0] && INFO_KEYS.every((key) => !values.value[key])) values.value = { ...found.used[0].values }
  } catch (cause) { if (alive) choicesError.value = messageOf(cause) }
}
watch(overwrite, async () => { await loadPlan(); void loadChoices() })
// 内容改过要重新确认
watch([values, overwrite], () => { confirmed.value = false }, { deep: true })
onMounted(async () => {
  opener = document.activeElement as HTMLElement | null
  dialog.value?.focus()
  await loadPlan()
  void loadChoices()
})
onBeforeUnmount(() => { alive = false; opener?.focus?.() })

const ready = computed(() => plan.value?.ready || [])
const skipped = computed(() => Object.entries(plan.value?.skipped || {}) as Array<[InfoSkip, number]>)
const complete = computed(() => INFO_KEYS.every((key) => values.value[key].trim()))
const tryFirst = computed(() => Boolean(plan.value && !plan.value.tried && ready.value.length > 1))
const shopCount = computed(() => new Set(ready.value.map((row) => row.shopKey)).size)
/** 每个大约 10 秒，不同的店同时补 */
const minutes = computed(() => {
  const perShop = new Map<string, number>()
  for (const row of ready.value) perShop.set(row.shopKey, (perShop.get(row.shopKey) || 0) + 1)
  return Math.max(1, Math.round((Math.max(0, ...perShop.values()) * 10) / 60))
})
const labelOf = (name: string) => choices.value?.origins.find((option) => option.name === name)?.label || name
const isUsed = (item: InfoValues) => INFO_KEYS.every((key) => item[key] === values.value[key])
const fieldsOf = (keys: InfoKey[]) => keys.map((key) => k(`missing.${key}`)).join('、')

async function go(count: number) {
  if (busy.value || !confirmed.value || !complete.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await window.api.storeEdits.fillInfo({ ids: ready.value.slice(0, count).map((row) => row.id), values: { ...values.value }, overwrite: overwrite.value })
    emit('started', result.count)
  } catch (cause) { error.value = messageOf(cause) } finally { busy.value = false }
}
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section ref="dialog" class="vg-dialog vg-dialog--wide fid" role="dialog" aria-modal="true" aria-labelledby="fill-info-title" tabindex="-1" data-testid="fill-info">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><ClipboardCheck :size="26" /></span><div><h2 id="fill-info-title">{{ k('fill.title') }}</h2><p>{{ k('fill.hint') }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="k('cancel')" @click="emit('close')"><X :size="20" /></button>
      </header>

      <div class="vg-dialog__body">
        <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
        <div class="fid__cols">
          <form class="fid__form" @submit.prevent>
            <div v-if="choicesError" class="vg-notice vg-notice--danger" role="alert"><span>{{ choicesError }}</span><button type="button" class="vg-btn vg-btn--xs" @click="loadChoices">{{ k('fill.again') }}</button></div>
            <p v-else-if="!choices && ready.length" class="fid__loading"><LoaderCircle :size="14" class="vg-spin" /><PageQueue name="store-read" @cancel="emit('close')">{{ k('fill.loading') }}</PageQueue></p>
            <div v-else-if="choices?.used.length" class="fid__used">
              <small>{{ k('fill.used') }}</small>
              <button v-for="item in choices.used.slice(0, 3)" :key="JSON.stringify(item.values)" type="button" :class="{ 'is-on': isUsed(item.values) }" @click="values = { ...item.values }"><span>{{ labelOf(item.values.origin) }} · {{ item.values.company }} · {{ item.values.address }}</span><em>{{ k('fill.usedCount', { count: countText(item.count, locale) }) }}</em></button>
            </div>
            <label class="vg-field"><span class="vg-field__label">{{ k('fill.origin') }}</span>
              <select v-model="values.origin" class="vg-select" :disabled="!choices" data-testid="fill-origin">
                <option value="" disabled>{{ k('fill.pickOrigin') }}</option>
                <option v-if="values.origin && !choices?.origins.some((option) => option.name === values.origin)" :value="values.origin">{{ values.origin }}</option>
                <option v-for="option in choices?.origins" :key="option.name" :value="option.name">{{ option.label }}</option>
              </select>
            </label>
            <label class="vg-field"><span class="vg-field__label">{{ k('fill.company') }}</span><input v-model="values.company" class="vg-input" type="text" :maxlength="INFO_MAX_LENGTH" :placeholder="k('fill.companyHint')" data-testid="fill-company" /></label>
            <label class="vg-field"><span class="vg-field__label">{{ k('fill.address') }}</span><input v-model="values.address" class="vg-input" type="text" :maxlength="INFO_MAX_LENGTH" :placeholder="k('fill.addressHint')" data-testid="fill-address" /></label>
            <div class="fid__switch">
              <button type="button" class="vg-switch" :class="{ 'is-on': overwrite }" role="switch" :aria-checked="overwrite" :aria-label="k('fill.overwrite')" data-testid="fill-overwrite" @click="overwrite = !overwrite"><span class="vg-switch__track" /></button>
              <span><b>{{ k('fill.overwrite') }}</b><small>{{ k(overwrite ? 'fill.overwriteOn' : 'fill.overwriteOff') }}</small></span>
            </div>
          </form>

          <div class="fid__goods">
            <h3>{{ ready.length ? k('fill.ready', { count: countText(ready.length, locale) }) : plan ? k('fill.none') : '' }}</h3>
            <ul v-if="ready.length" data-testid="fill-list">
              <li v-for="row in ready" :key="row.id">
                <img v-if="row.thumb" :src="row.thumb" alt="" loading="lazy" @error="hideBroken" />
                <span><b :title="row.title">{{ row.title }}</b><small><template v-if="shopCount > 1">{{ row.shopName }} · </template>{{ row.missing.length === INFO_KEYS.length ? k('fill.allMissing') : row.missing.length ? k('fill.someMissing', { names: fieldsOf(row.missing) }) : k('fill.replace') }}</small></span>
              </li>
            </ul>
            <div v-if="skipped.length" class="fid__skip"><AlertTriangle :size="14" /><span>{{ skipped.map(([reason, count]) => k(`fill.skip.${reason}`, { count: countText(count, locale) })).join('；') }}</span></div>
          </div>
        </div>
      </div>

      <footer class="vg-dialog__foot">
        <button type="button" class="fid__confirm" role="checkbox" :aria-checked="confirmed" :disabled="!complete || !ready.length" data-testid="fill-confirm" @click="confirmed = !confirmed"><i :class="{ 'is-on': confirmed }"><Check :size="13" /></i><span><b>{{ k('fill.confirm') }}</b><small>{{ k('fill.time', { count: minutes }) }}</small></span></button>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ k('cancel') }}</button>
          <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': !tryFirst }" :disabled="!confirmed || !ready.length || busy" v-need="['products','editShopProducts']" data-testid="fill-all" @click="go(ready.length)">{{ ready.length > 1 ? k('fill.all', { count: countText(ready.length, locale) }) : k('fill.one') }}</button>
          <button v-if="tryFirst" type="button" class="vg-btn vg-btn--primary" :disabled="!confirmed || busy" v-need="['products','editShopProducts']" data-testid="fill-first" @click="go(1)">{{ k('fill.first') }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.fid { max-width: 900px; outline: none; }
.fid__cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 28px; }
.fid__form { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.fid__loading { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--theme-text-muted); font-size: 13px; }
.fid__used { display: flex; flex-direction: column; gap: 6px; }
.fid__used > small { color: var(--theme-text-muted); font-size: 13px; }
.fid__used button { display: flex; align-items: center; gap: 10px; padding: 8px 11px; border: 1px solid var(--theme-border); border-radius: 8px; background: none; color: var(--theme-text-secondary); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.fid__used button:hover { border-color: var(--theme-border-control); color: var(--theme-text); }
.fid__used button.is-on { border-color: var(--theme-accent); color: var(--theme-text); }
.fid__used span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fid__used em { flex: none; color: var(--theme-text-muted); font-size: 12px; font-style: normal; }
.fid__switch { display: flex; align-items: center; gap: 12px; }
.fid__switch > span { display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
.fid__switch b { font-weight: 600; }
.fid small { color: var(--theme-text-muted); font-size: 12px; line-height: 1.5; }
.fid__goods { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.fid__goods h3 { margin: 0; font-size: 13px; font-weight: 600; }
.fid__goods ul { height: 300px; margin: 0; padding: 4px 0; overflow-y: auto; border: 1px solid var(--theme-divider); border-radius: 8px; list-style: none; }
.fid__goods li { display: flex; align-items: center; gap: 11px; padding: 6px 12px; content-visibility: auto; contain-intrinsic-size: auto 52px; }
.fid__goods img { flex: none; width: 40px; height: 40px; border-radius: 6px; background: var(--theme-panel-soft); object-fit: cover; }
.fid__goods li span { display: flex; flex-direction: column; min-width: 0; }
.fid__goods li b { overflow: hidden; font-size: 13px; font-weight: 400; text-overflow: ellipsis; white-space: nowrap; }
.fid__skip { display: flex; gap: 8px; color: var(--theme-text-muted); font-size: 13px; line-height: 1.6; }
.fid__skip svg { flex: none; margin-top: 3px; }
.fid__confirm { display: flex; align-items: center; gap: 11px; padding: 0; border: 0; background: none; color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.fid__confirm:disabled { cursor: not-allowed; opacity: .5; }
.fid__confirm i { display: grid; flex: none; place-items: center; width: 20px; height: 20px; border: 1.5px solid var(--theme-border-control); border-radius: 6px; color: transparent; }
.fid__confirm i.is-on { border-color: var(--theme-accent); background: var(--theme-accent); color: var(--theme-on-accent); }
.fid__confirm span { display: flex; flex-direction: column; gap: 1px; font-size: 13px; }
.fid__confirm b { font-weight: 600; }
@media (max-width: 860px) { .fid__cols { grid-template-columns: 1fr; } .fid__goods ul { height: 200px; } }
</style>
