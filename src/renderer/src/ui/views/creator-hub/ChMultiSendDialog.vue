<script setup lang="ts">
// 几家店的达人一起发：软件按店分开，用各自店铺的账号发；一次确认，每家店各建一个任务。
import { computed, ref, watch } from 'vue'
import { Info, Languages, MessageCircle, RefreshCw, Send, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { isOwner } from '@/lib/teamAccess'
import { vNeed } from '@/lib/teamNeed'
import type { CreatorHubMessageTemplate, CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { DEFAULT_INVITE_MESSAGE, INVITE_MESSAGE_MAX, MESSAGE_MAX, messageProblem, type OutreachKind, type OutreachPlan, type OutreachProduct, type OutreachSkip } from '../../../../../shared/creatorOutreach'
import { pitchLang, pitchText } from '../../../../../shared/creatorPitch'
import { NUDGE_WINDOW } from '../../../../../shared/creatorSamples'
import { creatorHubError, formatCount, joinNames } from './creatorHubFormat'
import { useChDialog } from './useChDialog'

const props = defineProps<{ kind: OutreachKind | null; rows: CreatorHubPoolRow[]; shops: CreatorHubShop[]; templates: CreatorHubMessageTemplate[] }>()
const emit = defineEmits<{ close: []; created: [people: number]; login: [shop: CreatorHubShop]; single: [kind: OutreachKind, rows: CreatorHubPoolRow[]] }>()
const { t, locale } = useI18n()
const api = window.api.tiktokCreatorHub

const isInvite = computed(() => props.kind === 'invite')
const max = computed(() => (isInvite.value ? INVITE_MESSAGE_MAX : MESSAGE_MAX))
const message = ref('')
const templateId = ref('')
const chinese = ref<{ of: string; text: string } | null>(null)
const translating = ref(false)
const busy = ref(false)
const error = ref('')
/** 发邀约时合作过的人平台不收，改发私信：这段话和计划单独一份 */
const oldMessage = ref('')
const isOld = (row: CreatorHubPoolRow) => isInvite.value && row.collaborated && !row.blocked && !row.blockedByShop
type Part = { plan?: OutreachPlan; old?: OutreachPlan; products?: OutreachProduct[]; failed?: string }
const parts = ref<Record<string, Part>>({})
/** 已经建好任务的店：前一家成了、后一家出错，再点时只补没成的 */
const started = ref(new Set<string>())
let people = 0
/** 一家店可能要建两个任务（邀约 + 私信），建过的不重复建 */
let made = new Set<string>()
let seq = 0

const groups = computed(() => {
  const map = new Map<string, CreatorHubPoolRow[]>()
  for (const row of props.rows) map.set(row.shopId, [...(map.get(row.shopId) || []), row])
  return [...map].flatMap(([shopId, rows]) => { const shop = props.shops.find((item) => item.id === shopId); return shop ? [{ shop, rows }] : [] })
})
const creatorsOf = (rows: CreatorHubPoolRow[]) => rows.map((row) => ({ creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, invitedIn90d: row.invitedIn90d, collaborated: row.collaborated, blocked: row.blocked || row.blockedByShop }))
const templateOptions = computed(() => (isInvite.value ? [{ id: 'invite-default', name: t('creatorHub.outreach.invite.defaultTemplate'), body: DEFAULT_INVITE_MESSAGE }, ...props.templates] : props.templates))
function fillDefault() {
  const first = templateOptions.value[0]
  if (message.value.trim() || !first || !props.kind) return
  templateId.value = first.id
  message.value = first.body
}
watch(() => props.templates, fillDefault)
function pickTemplate(id: string) {
  templateId.value = id
  const found = templateOptions.value.find((item) => item.id === id)
  if (found) message.value = found.body
}

async function check(shop: CreatorHubShop, rows: CreatorHubPoolRow[], mine: number) {
  const olds = rows.filter(isOld)
  const input = { shopId: shop.id, kind: props.kind!, creators: creatorsOf(rows.filter((row) => !isOld(row))), spread: true }
  const oldInput = { shopId: shop.id, kind: 'message' as const, creators: creatorsOf(olds), spread: true }
  const put = (value: Partial<Part>) => { if (mine === seq) parts.value = { ...parts.value, [shop.id]: { ...parts.value[shop.id], ...value } } }
  try {
    const [plan, products, old] = await Promise.all([api.outreachPlan(input), isInvite.value ? api.outreachProducts({ shopId: shop.id }) : undefined, olds.length ? api.outreachPlan(oldInput) : undefined])
    put({ plan, old, products: products?.last.map((item) => ({ ...item, adsCommission: item.adsCommission ?? products.adsCommission })), failed: undefined })
    // 平台额度要联网读：回来再算一次
    void api.platformQuota({ shopId: shop.id }).then(async () => { if (mine === seq) put({ plan: await api.outreachPlan(input), ...(olds.length ? { old: await api.outreachPlan(oldInput) } : {}) }) }).catch(() => undefined)
  } catch (err) { put({ failed: creatorHubError(err, t) }) }
}
watch([() => props.kind, () => props.rows], ([kind]) => {
  const mine = ++seq
  if (!kind) return
  message.value = ''
  templateId.value = ''
  chinese.value = null
  error.value = ''
  parts.value = {}
  started.value = new Set()
  people = 0
  made = new Set()
  fillDefault()
  oldMessage.value = pitchText({ kind: 'old', lang: pitchLang(groups.value[0]?.shop.region), reasons: ['sample'] })
  for (const { shop, rows } of groups.value) void check(shop, rows, mine)
}, { immediate: true })

const NAMES = 5
function namesOf(rows: Array<CreatorHubPoolRow | undefined>) {
  const list = rows.map((row) => row?.nickname || row?.handle || '').filter(Boolean)
  const head = joinNames(list.slice(0, NAMES), locale.value)
  return list.length > NAMES ? t('creatorHub.multi.andMore', { names: head, n: list.length }) : head
}
type State = 'wait' | 'send' | 'sent' | 'expired' | 'noProducts' | 'nobody' | 'failed'
const lines = computed(() => groups.value.map(({ shop, rows }) => {
  const part = parts.value[shop.id]
  const plan = part?.plan
  const skipped = [...(plan?.skippedWho || []), ...(part?.old?.skippedWho || [])]
  const olds = part?.old?.ready || 0
  const all = (plan?.ready || 0) + olds
  const gone = new Set(skipped.map((item) => item.creatorId))
  const ready = rows.filter((row) => !gone.has(row.creatorId) && /^\d+$/.test(row.creatorId))
  const state: State = started.value.has(shop.id) ? 'sent' : shop.loginState === 'expired' ? 'expired' : part?.failed ? 'failed' : !plan ? 'wait' : !all ? 'nobody' : isInvite.value && !part?.products?.length ? 'noProducts' : 'send'
  const byReason = new Map<OutreachSkip, string[]>()
  for (const item of skipped) byReason.set(item.skip, [...(byReason.get(item.skip) || []), item.creatorId])
  const skipText = [...byReason].map(([reason, ids]) => t('creatorHub.multi.skipped', { names: namesOf(ids.map((id) => rows.find((row) => row.creatorId === id))), why: t(`creatorHub.outreach.skip.${reason}`) }))
  const rates = part?.products?.map((item) => item.commission) || []
  const notes = state === 'expired' ? [namesOf(rows), t('creatorHub.multi.expired')]
    : state === 'failed' ? [part!.failed!]
    : state === 'wait' ? [namesOf(rows)]
    : [ready.length ? namesOf(ready) : '', ...skipText, plan && plan.today + (part?.old?.today || 0) < all ? t('creatorHub.multi.spread', { today: formatCount(plan.today + (part?.old?.today || 0)), rest: formatCount(all - plan.today - (part?.old?.today || 0)) }) : '', olds ? t('creatorHub.reach.oldToo', { n: formatCount(olds) }) : '', state === 'noProducts' ? t('creatorHub.multi.noProducts') : isInvite.value && rates.length ? t('creatorHub.multi.products', { n: rates.length, rate: Math.min(...rates) === Math.max(...rates) ? `${rates[0]}%` : `${Math.min(...rates)}–${Math.max(...rates)}%` }) : '']
  return { shop, rows, state, count: state === 'send' ? all : 0, news: plan?.ready || 0, olds, note: notes.filter(Boolean).join(/^(zh|ja)/.test(locale.value) ? '；' : '; ') }
}))
const total = computed(() => lines.value.reduce((sum, line) => sum + line.count, 0))
const waiting = computed(() => lines.value.some((line) => line.state === 'wait'))
const mixed = computed(() => new Set(lines.value.filter((line) => line.state === 'send').map((line) => String(line.shop.region || '').toUpperCase())).size > 1)
const problem = computed(() => (lines.value.some((line) => line.state === 'send' && line.news) ? messageProblem(message.value, max.value) : undefined))
/** 全是合作过的人时，只要私信那一段 */
const hasNew = computed(() => !props.rows.every(isOld))
const hasOld = computed(() => props.rows.some(isOld))
const oldProblem = computed(() => (lines.value.some((line) => line.state === 'send' && line.olds) ? messageProblem(oldMessage.value, MESSAGE_MAX) : undefined))
const problemText = computed(() => { const bad = problem.value || oldProblem.value; return bad && bad !== 'empty' ? t(`creatorHub.outreach.errors.OUTREACH_MESSAGE_${bad.toUpperCase()}`) : '' })
const tone: Record<State, string> = { wait: 'neutral', send: 'success', sent: 'success', expired: 'danger', noProducts: 'warning', nobody: 'neutral', failed: 'danger' }

async function translate() {
  const text = message.value.trim()
  if (!text || translating.value) return
  translating.value = true
  error.value = ''
  try { chinese.value = { of: text, text: await api.outreachChinese({ text }) } } catch (err) { error.value = creatorHubError(err, t) } finally { translating.value = false }
}
async function send() {
  if (busy.value || problem.value || oldProblem.value || waiting.value || !total.value) return
  busy.value = true
  error.value = ''
  try {
    for (const line of lines.value.filter((item) => item.state === 'send')) {
      const date = new Date()
      const name = `KLIPMILL ${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
      const products = parts.value[line.shop.id]?.products?.map((item) => ({ ...item })) || []
      const base = { shopId: line.shop.id, spread: true, window: { ...NUDGE_WINDOW }, name }
      const add = async (key: string, input: Parameters<typeof api.outreachCreate>[0]) => {
        if (made.has(key)) return
        const task = await api.outreachCreate(input)
        made.add(key)
        people += task.counts.queued + task.counts.running + task.counts.done
      }
      if (line.news) await add(`${line.shop.id}:main`, { ...base, kind: props.kind!, creators: creatorsOf(line.rows.filter((row) => !isOld(row))), message: message.value.trim(), ...(isInvite.value ? { products, freeSample: true, sampleAutoReview: false } : {}) })
      if (line.olds) await add(`${line.shop.id}:old`, { ...base, kind: 'message', creators: creatorsOf(line.rows.filter(isOld)), message: oldMessage.value.trim(), products: products.slice(0, 1) })
      started.value = new Set([...started.value, line.shop.id])
    }
    emit('created', people)
  } catch (err) { error.value = creatorHubError(err, t) } finally { busy.value = false }
}
const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value, content: () => [message.value, oldMessage.value] })
</script>

<template>
  <Teleport to="body">
    <div v-if="kind" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog ch-multi" role="dialog" aria-modal="true" data-testid="creator-hub-multi-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><MessageCircle v-if="kind === 'message'" :size="19" /><Send v-else :size="19" /></span>
            <div><h2>{{ t(`creatorHub.multi.title.${kind}`, { n: formatCount(rows.length) }) }}</h2><span class="vg-muted">{{ t('creatorHub.multi.sub', { n: groups.length }) }}</span></div>
          </div>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <div class="cx-shops">
            <div v-for="line in lines" :key="line.shop.id" class="cx-shop" :data-testid="`creator-hub-multi-${line.shop.id}`">
              <div><b>{{ line.shop.name }}</b><small>{{ line.note }}</small></div>
              <button v-if="line.state === 'expired' && isOwner()" class="vg-btn vg-btn--sm" @click="emit('login', line.shop)">{{ t('creatorHub.today.login.go') }}</button>
              <button v-else-if="kind === 'invite' && (line.state === 'send' || line.state === 'noProducts')" class="vg-btn vg-btn--sm" :disabled="busy" @click="emit('single', kind, line.rows)">{{ t('creatorHub.multi.single') }}</button>
              <span class="km-tag" :class="tone[line.state]">{{ t(`creatorHub.multi.state.${line.state}`, { n: formatCount(line.count) }) }}</span>
            </div>
          </div>
          <template v-if="hasNew">
            <div class="cx-label">
              <span>{{ t('creatorHub.multi.content') }}</span>
              <select class="vg-select vg-select--sm" :value="templateId" :aria-label="t('creatorHub.multi.template')" @change="pickTemplate(($event.target as HTMLSelectElement).value)">
                <option value="" disabled>{{ t('creatorHub.multi.template') }}</option>
                <option v-for="item in templateOptions" :key="item.id" :value="item.id">{{ item.name }}</option>
              </select>
            </div>
            <textarea v-model="message" class="vg-textarea co-textarea" rows="4" :maxlength="max" data-testid="creator-hub-multi-text" />
            <div v-if="chinese && chinese.of === message.trim()" class="cx-zh"><Languages :size="14" />{{ chinese.text }}</div>
            <button v-else type="button" class="vg-link cx-zh" :disabled="translating || !message.trim()" @click="translate"><RefreshCw v-if="translating" :size="14" class="vg-spin" /><Languages v-else :size="14" />{{ t('creatorHub.multi.chinese') }}</button>
          </template>
          <template v-if="hasOld">
            <div class="cx-label"><span>{{ t('creatorHub.reach.multiOld') }}</span></div>
            <textarea v-model="oldMessage" class="vg-textarea co-textarea" rows="3" :maxlength="MESSAGE_MAX" data-testid="creator-hub-multi-old" />
          </template>
          <div v-if="mixed" class="vg-notice vg-notice--warning"><Info :size="16" /><span>{{ t('creatorHub.multi.mixed') }}</span></div>
          <div v-if="problemText" class="vg-notice vg-notice--warning"><Info :size="16" /><span>{{ problemText }}</span></div>
          <div v-if="error" class="vg-notice vg-notice--danger"><Info :size="16" /><span>{{ error }}</span></div>
        </div>
        <div class="vg-dialog__foot">
          <span class="vg-muted">{{ t(isInvite ? 'creatorHub.multi.footInvite' : 'creatorHub.multi.foot', { from: NUDGE_WINDOW.from, to: NUDGE_WINDOW.to }) }}</span>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" :disabled="busy" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
            <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--primary" :disabled="busy || waiting || Boolean(problem || oldProblem) || !total" data-testid="creator-hub-multi-send" @click="send"><RefreshCw v-if="busy || waiting" :size="14" class="vg-spin" /><Send v-else :size="14" />{{ t('creatorHub.multi.send', { n: formatCount(total) }) }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
