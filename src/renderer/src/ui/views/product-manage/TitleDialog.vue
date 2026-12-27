<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Check, LoaderCircle, Sparkles, Square, Type, Undo2, X } from 'lucide-vue-next'
import type { ChangePlan, ChangeSkip } from '../../../../../shared/storeEdits'
import { applyTitleRule, cleanTitle, EMPTY_TITLE_RULE, losesCode, TITLE_AI_BATCH, titleProblem, type TitleRule } from '../../../../../shared/storeTitles'
import { countText, hideBroken, messageOf } from './goods'

/** 改标题：左边批量删改或让 AI 重写，右边每个标题都能直接改，看过再提交 */
const props = defineProps<{ ids: string[] }>()
const emit = defineEmits<{ close: []; started: [count: number] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.retitle.${key}`, params)

const WAYS = ['edit', 'ai'] as const
const dialog = ref<HTMLElement | null>(null)
const plan = ref<ChangePlan | null>(null)
const way = ref<(typeof WAYS)[number]>('edit')
const rule = ref<TitleRule>({ ...EMPTY_TITLE_RULE })
const want = ref('')
/** AI 写的、自己改的：商品 id → 标题。自己改的最优先 */
const ideas = ref<Record<string, { title: string; zh: string }>>({})
const own = ref<Record<string, string>>({})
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
const rows = computed(() => ready.value.map((row) => {
  const idea = ideas.value[row.id]
  // AI 写过的，删改规则接着在它上面生效
  const suggested = applyTitleRule(idea?.title ?? row.title, rule.value)
  const text = own.value[row.id] ?? suggested
  const to = cleanTitle(text)
  const changed = to !== cleanTitle(row.title)
  return { row, text, to, changed, own: own.value[row.id] !== undefined, zh: idea && to === idea.title ? idea.zh : '', problem: changed ? titleProblem(to, row.region || '') : undefined, lost: changed ? losesCode(row.title, to) : '' }
}))
const usable = computed(() => rows.value.filter((item) => item.changed && !item.problem))
const blocked = computed(() => rows.value.filter((item) => item.problem).length)
const lost = computed(() => usable.value.filter((item) => item.lost).length)
const tryFirst = computed(() => Boolean(plan.value && !plan.value.tried && usable.value.length > 1))
const unwritten = computed(() => ready.value.filter((row) => !ideas.value[row.id]))
/** 每个大约 8 秒，不同的店同时做 */
const minutes = computed(() => {
  const perShop = new Map<string, number>()
  for (const { row } of usable.value) perShop.set(row.shopKey, (perShop.get(row.shopKey) || 0) + 1)
  return Math.max(1, Math.round((Math.max(0, ...perShop.values()) * 8) / 60))
})

// 任何一个标题变了，都要重新确认
watch([rule, ideas, own], () => { confirmed.value = false }, { deep: true })
onMounted(async () => {
  opener = document.activeElement as HTMLElement | null
  dialog.value?.focus()
  try { plan.value = await window.api.storeEdits.planChange({ ids: [...props.ids], kind: 'title' }) } catch (cause) { error.value = messageOf(cause) }
})
onBeforeUnmount(() => { alive = false; opener?.focus?.() })

function type(id: string, value: string) { own.value = { ...own.value, [id]: value } }
/** 回到原来的标题 */
function reset(id: string) {
  const drop = <T,>(from: Record<string, T>) => Object.fromEntries(Object.entries(from).filter(([key]) => key !== id)) as Record<string, T>
  const title = ready.value.find((row) => row.id === id)?.title || ''
  ideas.value = drop(ideas.value)
  // 左边还有规则在改它：记成「自己改的」，免得马上又变掉
  own.value = applyTitleRule(title, rule.value) === cleanTitle(title) ? drop(own.value) : { ...own.value, [id]: title }
}
/** 没写过的先写；都写过了就全部重写 */
async function write() {
  if (writing.value) return
  const ids = (unwritten.value.length ? unwritten.value : ready.value).map((row) => row.id)
  error.value = ''
  halted = false
  writing.value = { done: 0, total: ids.length }
  try {
    for (let at = 0; at < ids.length && alive && !halted; at += TITLE_AI_BATCH) {
      const part = ids.slice(at, at + TITLE_AI_BATCH)
      const found = await window.api.storeEdits.rewriteTitles({ ids: part, want: want.value.trim() })
      if (!alive) return
      ideas.value = { ...ideas.value, ...Object.fromEntries(found.map((item) => [item.id, { title: item.title, zh: item.zh }])) }
      const got = new Set(found.map((item) => item.id))
      own.value = Object.fromEntries(Object.entries(own.value).filter(([id]) => !got.has(id)))
      writing.value = { done: Math.min(ids.length, at + part.length), total: ids.length }
    }
  } catch (cause) { if (alive) error.value = messageOf(cause) } finally { writing.value = null }
}
async function go(count: number) {
  if (busy.value || !confirmed.value || !usable.value.length) return
  busy.value = true
  error.value = ''
  try {
    const result = await window.api.storeEdits.changeTitles({ items: usable.value.slice(0, count).map((item) => ({ id: item.row.id, from: item.row.title, to: item.to })) })
    emit('started', result.count)
  } catch (cause) { error.value = messageOf(cause) } finally { busy.value = false }
}
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section ref="dialog" class="vg-dialog vg-dialog--wide cd td" role="dialog" aria-modal="true" aria-labelledby="retitle-title" tabindex="-1" data-testid="retitle-dialog">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><Type :size="26" /></span><div><h2 id="retitle-title">{{ t('listing.goods.change.title.title') }}</h2><p>{{ k('hint') }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="t('listing.goods.cancel')" @click="emit('close')"><X :size="20" /></button>
      </header>

      <div class="vg-dialog__body">
        <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
        <div class="cd__cols">
          <form class="cd__form" @submit.prevent>
            <div class="cd__tabs" role="radiogroup" :aria-label="t('listing.goods.change.title.title')">
              <button v-for="item in WAYS" :key="item" type="button" role="radio" :aria-checked="way === item" :class="{ 'is-on': way === item }" :data-testid="`retitle-${item}`" @click="way = item">{{ k(`way.${item}`) }}</button>
            </div>
            <template v-if="way === 'edit'">
              <label class="vg-field"><span class="vg-field__label">{{ k('find') }}</span><input v-model="rule.find" class="vg-input" type="text" :placeholder="k('findHint')" data-testid="retitle-find" /></label>
              <label class="vg-field"><span class="vg-field__label">{{ k('replace') }}</span><input v-model="rule.replace" class="vg-input" type="text" :placeholder="k('replaceHint')" data-testid="retitle-replace" /></label>
              <div class="td__pair">
                <label class="vg-field"><span class="vg-field__label">{{ k('prefix') }}</span><input v-model="rule.prefix" class="vg-input" type="text" data-testid="retitle-prefix" /></label>
                <label class="vg-field"><span class="vg-field__label">{{ k('suffix') }}</span><input v-model="rule.suffix" class="vg-input" type="text" data-testid="retitle-suffix" /></label>
              </div>
              <button type="button" class="cd__confirm td__strip" role="checkbox" :aria-checked="rule.strip" data-testid="retitle-strip" @click="rule.strip = !rule.strip"><i :class="{ 'is-on': rule.strip }"><Check :size="13" /></i><span><b>{{ k('strip') }}</b><small>{{ k('stripHint') }}</small></span></button>
            </template>
            <template v-else>
              <label class="vg-field"><span class="vg-field__label">{{ k('want') }}</span><textarea v-model="want" class="vg-input td__want" rows="3" maxlength="200" :placeholder="k('wantHint')" data-testid="retitle-want" /></label>
              <button v-if="writing" type="button" class="vg-btn" @click="halted = true"><LoaderCircle :size="14" class="vg-spin" />{{ k('writing', { done: writing.done, total: writing.total }) }}<Square :size="11" /></button>
              <button v-else type="button" class="vg-btn" :disabled="!ready.length" v-need="['products','spendPoints']" data-testid="retitle-write" @click="write"><Sparkles :size="14" />{{ k(unwritten.length ? 'write' : 'rewrite', { count: countText(unwritten.length || ready.length, locale) }) }}</button>
              <p class="cd__note">{{ k('aiTip') }}</p>
            </template>
          </form>

          <div class="cd__goods">
            <h3>{{ !plan ? '' : ready.length ? t('listing.goods.change.ready', { count: countText(ready.length, locale) }) : k('none') }}</h3>
            <ul v-if="ready.length" data-testid="retitle-list">
              <li v-for="item in rows" :key="item.row.id" class="td__item">
                <img v-if="item.row.thumb" :src="item.row.thumb" alt="" loading="lazy" @error="hideBroken" />
                <div>
                  <small class="td__old" :title="item.row.title">{{ shopCount > 1 ? `${item.row.shopName} · ` : '' }}{{ item.changed ? item.row.title : k('same') }}</small>
                  <textarea class="vg-input" spellcheck="false" :class="{ 'is-changed': item.changed, 'is-bad': item.problem }" rows="2" :value="item.text" :aria-label="k('newTitle')" data-testid="retitle-own" @input="type(item.row.id, ($event.target as HTMLTextAreaElement).value)" @keydown.enter.prevent />
                  <small class="td__foot"><span v-if="item.problem" class="is-bad">{{ k(`problem.${item.problem}`) }}</span><span v-else-if="item.lost" class="is-warn">{{ k('lost', { code: item.lost }) }}</span><span v-else>{{ item.zh }}</span><em>{{ item.to.length }}</em></small>
                </div>
                <button type="button" class="cd__open" :class="{ 'is-off': !item.changed }" :disabled="!item.changed" :title="k('reset')" :aria-label="k('reset')" data-testid="retitle-reset" @click="reset(item.row.id)"><Undo2 :size="15" /></button>
              </li>
            </ul>
            <p v-if="lost" class="cd__note is-warn" data-testid="retitle-lost"><AlertTriangle :size="14" />{{ k('lostNote', { count: countText(lost, locale) }) }}</p>
            <p v-if="blocked" class="cd__note is-warn" data-testid="retitle-blocked"><AlertTriangle :size="14" />{{ t('listing.goods.change.blocked', { count: countText(blocked, locale) }) }}</p>
            <p v-if="skipped.length" class="cd__note" data-testid="retitle-skipped"><AlertTriangle :size="14" />{{ skipped.map(([reason, count]) => t(`listing.goods.change.skip.${reason}`, { count: countText(count, locale) })).join('；') }}</p>
          </div>
        </div>
      </div>

      <footer class="vg-dialog__foot">
        <button type="button" class="cd__confirm" role="checkbox" :aria-checked="confirmed" :disabled="!usable.length || Boolean(writing)" data-testid="retitle-confirm" @click="confirmed = !confirmed"><i :class="{ 'is-on': confirmed }"><Check :size="13" /></i><span><b>{{ k('confirm') }}</b><small>{{ t('listing.goods.change.time', { count: minutes }) }}</small></span></button>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ t('listing.goods.cancel') }}</button>
          <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': !tryFirst }" :disabled="!confirmed || !usable.length || busy || Boolean(writing)" v-need="['products','editShopProducts']" data-testid="retitle-all" @click="go(usable.length)">{{ usable.length > 1 ? t('listing.goods.change.all.price', { count: countText(usable.length, locale) }) : t('listing.goods.change.title.title') }}</button>
          <button v-if="tryFirst" type="button" class="vg-btn vg-btn--primary" :disabled="!confirmed || busy || Boolean(writing)" v-need="['products','editShopProducts']" data-testid="retitle-first" @click="go(1)">{{ t('listing.goods.change.first') }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped src="./change-dialog.css"></style>
<style scoped src="./text-dialog.css"></style>
