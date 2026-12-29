<script setup lang="ts">
// 「今天」：今天要办的事排成一张清单，办完一条少一条；右边是今天最值得联系的人；下面是几家店近 30 天的账。
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { CircleCheck, CirclePause, Clock3, KeyRound, LayoutDashboard, MessageCircle, PackageCheck, RefreshCw, Search, Send, Truck, Video, type LucideIcon } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { can, isOwner } from '@/lib/teamAccess'
import { usePageLoader } from '@/lib/pageCache'
import type { CreatorHubAutoSync, CreatorHubOverview, CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import type { CreatorMoneyReport } from '../../../../../shared/creatorMoney'
import { nudgeReady, type SampleNudge, type SampleShipRow } from '../../../../../shared/creatorSamples'
import { todayDone, todayItems, todayUnknown, type CreatorTodayShop, type TodayItem, type TodayKind, type TodaySending } from '../../../../../shared/creatorToday'
import ChIndexHint from './ChIndexHint.vue'
import ChSampleNudgeDialog from './ChSampleNudgeDialog.vue'
import ChSyncTime from './ChSyncTime.vue'
import ChTodayPicks from './ChTodayPicks.vue'
import { creatorHubError, formatCount, formatDateTime, formatMoney, formatMoneyShort, formatPercent, joinNames, shopMoney, type CreatorDetailTarget } from './creatorHubFormat'
import { timesText } from './creatorMoneyDays'

type Tone = 'success' | 'error' | 'info'
const props = defineProps<{ rows: CreatorTodayShop[] | null; failed: string; overview: CreatorHubOverview | null; shops: CreatorHubShop[]; shopId?: string; showShops: boolean; /** 数据重读一次就 +1 */ tick: number; syncing: boolean; /** 联系过谁；发完就变 */ marks?: unknown }>()
const emit = defineEmits<{
  go: [target: 'review' | 'ship' | 'reply' | 'discover' | 'money' | 'shops']
  task: [shopId: string, taskId: string]
  login: [shopId: string]
  sync: [shopIds: string[]]
  reload: []
  started: []
  notify: [text: string, tone?: Tone]
  invite: [rows: CreatorHubPoolRow[]]
  message: [rows: CreatorHubPoolRow[]]
  detail: [target: CreatorDetailTarget]
}>()
const { t, locale } = useI18n()
const api = window.api.tiktokCreatorHub
const HOUR = 3_600_000
const DAY = 24 * HOUR

const now = ref(Date.now())
const clock = setInterval(() => { now.value = Date.now() }, 60_000)
onBeforeUnmount(() => clearInterval(clock))
watch(() => props.rows, () => { now.value = Date.now() })

const shopName = (id: string) => props.shops.find((shop) => shop.id === id)?.name || ''
const names = (ids: string[]) => joinNames(ids.map(shopName), locale.value)
const rows = computed(() => (props.rows || []).filter((row) => props.shops.some((shop) => shop.id === row.shopId)))
const items = computed(() => todayItems(rows.value))
const done = computed(() => todayDone(rows.value))
const doneText = computed(() => (['review', 'reply', 'nudge'] as const).filter((key) => done.value[key]).map((key) => t(`creatorHub.today.done.${key}`, { n: formatCount(done.value[key]) })).join(' · '))
const unknown = computed(() => todayUnknown(rows.value))
const tomorrow = computed(() => rows.value.reduce((sum, row) => sum + row.nudge.tomorrow, 0))

const icons: Record<TodayKind, LucideIcon> = { review: PackageCheck, ship: Truck, reply: MessageCircle, nudge: Video, stopped: CirclePause, login: KeyRound }
const tones: Record<TodayKind, string> = { review: 'warning', ship: 'warning', reply: 'info', nudge: 'info', stopped: 'danger', login: 'danger' }
function unitOf(kind: TodayKind) {
  const text = t(`creatorHub.today.unit.${kind}`)
  return text === '-' ? '' : text
}
/** 还剩 / 已经等了多久 */
function span(ms: number) {
  if (ms < HOUR) return t('creatorHub.today.time.soon')
  return ms < DAY ? t('creatorHub.today.time.hours', { n: Math.floor(ms / HOUR) }) : t('creatorHub.today.time.days', { n: Math.floor(ms / DAY) })
}
function titleOf(item: TodayItem) {
  if (item.kind !== 'stopped') return t(`creatorHub.today.${item.kind}.title`)
  // 只有邀约停了才叫「邀约停住了」
  const all = rows.value.flatMap((row) => row.stopped)
  return t(all.every((task) => task.kind === 'invite') ? 'creatorHub.today.stopped.title' : 'creatorHub.today.stopped.any')
}
function subOf(item: TodayItem) {
  if (item.kind === 'review') {
    const parts: string[] = []
    if (item.extra) parts.push(t('creatorHub.today.review.expiring', { n: item.extra }))
    if (item.at) parts.push(t('creatorHub.today.review.first', { time: span(Math.max(0, item.at - now.value)) }))
    if (item.over) parts.push(t('creatorHub.today.review.over', { n: item.over }))
    return parts.join(/^(zh|ja)/.test(locale.value) ? '，' : ', ')
  }
  if (item.kind === 'ship') return item.at == null ? '' : item.at > now.value ? t('creatorHub.today.ship.first', { time: span(item.at - now.value) }) : t('creatorHub.today.ship.late')
  if (item.kind === 'reply') return item.at == null ? t('creatorHub.today.reply.none') : t('creatorHub.today.reply.first', { time: span(now.value - item.at) })
  if (item.kind === 'stopped') return `${t(`creatorHub.outreach.note.${item.stopped!.note}`)} · ${t('creatorHub.today.stopped.left', { n: formatCount(item.extra) })}`
  return t(`creatorHub.today.${item.kind}.sub`)
}
const showCount = (item: TodayItem, count: number) => (item.kind !== 'login' && item.kind !== 'stopped') || count > 1
/** 哪几家店、各几个 */
const shopsText = (item: TodayItem) => item.shops.map((shop) => `${shopName(shop.shopId)}${showCount(item, shop.count) ? ` ${formatCount(shop.count)}` : ''}`).join(' · ')
const allowed = (item: TodayItem) => item.kind !== 'login' || isOwner()

/* ---------- 催视频：就在这里确认，不用再去找是哪几个 */
const nudging = ref<{ rows: SampleShipRow[]; nudge: SampleNudge | null } | null>(null)
const opening = ref(false)
async function openNudge() {
  if (opening.value) return
  opening.value = true
  const shopId = props.shopId
  try {
    const page = await api.samplesShip(shopId)
    if (shopId !== props.shopId) return
    const ready = page.rows.filter((row) => nudgeReady(row, Date.now()))
    if (ready.length) nudging.value = { rows: ready, nudge: page.nudge || null }
    else emit('reload')
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') } finally { opening.value = false }
}
function onNudged(count: number) {
  nudging.value = null
  emit('notify', t('creatorHub.samples.ship.sent', { n: count }), 'success')
  emit('started')
}
function act(item: TodayItem) {
  if (item.kind === 'nudge') void openNudge()
  else if (item.kind === 'stopped') emit('task', item.stopped!.shopId, item.stopped!.taskId)
  else if (item.kind === 'login') emit('login', item.shops[0].shopId)
  else emit('go', item.kind)
}

/* ---------- 软件正在做 */
const autoSync = ref<CreatorHubAutoSync | null>(null)
watch(() => props.tick, async () => { try { autoSync.value = await api.getAutoSync() } catch { /* 读不到就不显示这一条 */ } }, { immediate: true })
/** 今天 / 明天 09:00；再远写日期 */
function dayTime(at: number) {
  const day = (ts: number) => new Date(ts).setHours(0, 0, 0, 0)
  const gap = Math.round((day(at) - day(now.value)) / DAY)
  const time = formatDateTime(at)
  return gap === 0 ? t('creatorHub.today.day.today', { time: time.slice(-5) }) : gap === 1 ? t('creatorHub.today.day.tomorrow', { time: time.slice(-5) }) : time.slice(5)
}
const syncAt = computed(() => {
  if (!autoSync.value?.on) return 0
  const at = new Date(now.value).setHours(autoSync.value.hour, 0, 0, 0)
  return at > now.value ? at : at + DAY
})
function sendingSub(item: TodaySending) {
  const room = Math.max(0, item.limit - item.used)
  const head = t('creatorHub.today.auto.used', { used: formatCount(item.used), limit: formatCount(item.limit) })
  return `${head}${t(item.left <= room ? 'creatorHub.today.auto.leftToday' : 'creatorHub.today.auto.leftLater', { n: formatCount(item.left) })}`
}
const autos = computed(() => {
  const list: Array<{ key: string; icon: LucideIcon; title: string; sub: string; bar?: number }> = []
  const tail = (id: string) => (props.shops.length > 1 ? ` · ${shopName(id)}` : '')
  for (const row of rows.value) {
    for (const item of row.sending) list.push({ key: `${row.shopId}:${item.kind}`, icon: item.kind === 'invite' ? Send : MessageCircle, title: `${t(`creatorHub.today.auto.${item.kind}`)}${tail(row.shopId)}`, sub: sendingSub(item), bar: Math.min(100, Math.round((item.used / Math.max(1, Math.min(item.limit, item.used + item.left))) * 100)) })
    if (row.follow) list.push({ key: `${row.shopId}:follow`, icon: Clock3, title: `${t('creatorHub.today.auto.follow')}${tail(row.shopId)}`, sub: t('creatorHub.today.auto.followSub', { time: dayTime(row.follow.at), n: formatCount(row.follow.people) }) })
  }
  if (syncAt.value) list.push({ key: 'sync', icon: RefreshCw, title: t('creatorHub.today.auto.sync'), sub: dayTime(syncAt.value) })
  return list
})

/* ---------- 几家店近 30 天：和「投入和回报」同一份账 */
const canPick = can('tiktokCreatorHub.creatorPicks')
const canMoney = can('tiktokCreatorHub.creatorMoney')
const report = ref<CreatorMoneyReport | null>(null)
const reportFailed = ref(false)
const moneyLoader = usePageLoader()
let shownShop: string | undefined
async function loadMoney() {
  if (!canMoney) return
  const shopId = props.shopId
  if (shownShop !== (shopId || '')) report.value = null
  reportFailed.value = false
  try {
    await moneyLoader.run(`creator:money:${shopId || ''}:30`, () => api.creatorMoney({ shopId, days: 30 }), (value) => { report.value = value; shownShop = shopId || '' })
  } catch { reportFailed.value = !report.value }
}
watch([() => props.shopId, () => props.tick], () => void loadMoney(), { immediate: true })

/** 一行账：每家店一行，几家店时最后一行合计；成本没填全时只能说「最多」，倍数不给 */
type Book = { gmv: string; gmvFull: string; own: string; invest: string; investFull: string; net: string; netFull: string; bad: boolean; roi: string; sellers: string }
const ownText = (gmv: number | undefined, currency?: string) => (gmv ? t('creatorHub.today.shops.own', { money: formatMoneyShort(gmv, currency) }) : '')
function bookOf(money: CreatorMoneyReport['money'], currency: string | undefined, sellers: number | undefined, own: string): Book {
  return {
    gmv: formatMoneyShort(money.gmv, currency), gmvFull: formatMoney(money.gmv, currency), own,
    invest: formatMoneyShort(money.invest, currency), investFull: formatMoney(money.invest, currency),
    net: money.complete || money.net < 0 ? formatMoneyShort(money.net, currency) : t('creatorHub.money.atMost', { money: formatMoneyShort(money.net, currency) }), netFull: formatMoney(money.net, currency), bad: money.net < 0,
    roi: money.complete ? timesText(money.roi) : t('creatorHub.money.partial'), sellers: sellers == null ? '–' : formatCount(sellers),
  }
}
const books = computed(() => {
  const out: Record<string, Book> = {}
  for (const row of report.value?.shops || []) {
    const currency = shopMoney(props.shops, row.shopId)
    out[row.shopId] = bookOf(row.money, currency, row.sellers, ownText(row.own?.gmv, currency))
  }
  return out
})
const total = computed(() => {
  const value = report.value
  if (!value || props.shops.length < 2) return null
  return bookOf(value.money, value.currency, value.shops.reduce((sum, row) => sum + (row.sellers || 0), 0), '')
})
const totalRate = computed(() => props.overview?.totals.fulfillmentRate)
/** 没填进价的占成交多少：净赚会偏高 */
const costGap = computed(() => { const money = report.value?.money; return money?.missingGmv && money.gmv > 0 ? t('creatorHub.money.costMissing', { rate: formatPercent(money.missingGmv / money.gmv, 0) }) : '' })
const rateOf = (id: string) => props.overview?.shops.find((shop) => shop.shopId === id)?.fulfillmentRate
const rateText = (rate?: number | null) => (rate == null ? t('creatorHub.find.rate.none') : formatPercent(rate, 0))

/* ---------- 几家店 */
const rowOf = (id: string) => rows.value.find((row) => row.shopId === id)
const cells = (id: string) => {
  const row = rowOf(id)
  return [row?.samplesKnown ? row.review.count : null, row?.samplesKnown ? row.ship.count : null, row?.inboxKnown ? row.reply.count : null, row?.samplesKnown ? row.nudge.count : null]
}
const sumOf = (index: number) => { const list = props.shops.map((shop) => cells(shop.id)[index]).filter((n): n is number => n != null); return list.length ? formatCount(list.reduce((sum, n) => sum + n, 0)) : '–' }
</script>

<template>
  <div class="ct-page" data-testid="creator-hub-overview">
    <div v-if="!shops.length" class="vg-card vg-empty">
      <span class="vg-empty__icon"><LayoutDashboard :size="26" /></span>
      <h3>{{ t('creatorHub.overview.emptyTitle') }}</h3>
      <p>{{ t('creatorHub.noShopNotice') }}</p>
      <button class="vg-btn vg-btn--primary" @click="emit('go', 'shops')">{{ t('creatorHub.shops.add') }}</button>
    </div>
    <div v-else class="ct-two">
      <div class="ct-col">
        <ChIndexHint :waiting="!rows.length && !failed" />
        <section class="vg-card vg-card--flush" data-testid="creator-hub-today">
          <div class="ct-head">
            <b>{{ t('creatorHub.today.title') }}</b>
            <span v-if="items.length" class="vg-muted">{{ t('creatorHub.today.hint') }}</span>
            <span v-if="doneText" class="vg-muted ct-head__right" data-testid="creator-hub-today-done">{{ t('creatorHub.today.done.title') }}{{ doneText }}</span>
          </div>
          <div v-if="failed && !rows.length" class="vg-empty"><p>{{ failed }}</p><button class="vg-btn vg-btn--sm" @click="emit('reload')">{{ t('creatorHub.money.retry') }}</button></div>
          <div v-else-if="!props.rows" class="ct-wait"><span v-for="n in 4" :key="n" class="vg-skeleton" /></div>
          <template v-else>
            <div v-for="(item, index) in items" :key="item.kind" class="ct-todo" :data-testid="`creator-hub-today-${item.kind}`">
              <component :is="icons[item.kind]" :size="20" :class="`is-${tones[item.kind]}`" />
              <div class="ct-todo__n"><b>{{ formatCount(item.count) }}</b>{{ unitOf(item.kind) }}</div>
              <div class="ct-todo__main"><div><b>{{ titleOf(item) }}</b><span v-if="shops.length > 1" class="ct-chips" :title="shopsText(item)">{{ shopsText(item) }}</span></div><small :title="subOf(item)">{{ subOf(item) }}</small></div>
              <button v-if="allowed(item)" class="vg-btn" :class="{ 'vg-btn--primary': !index }" :disabled="item.kind === 'nudge' && opening" :data-testid="`creator-hub-today-${item.kind}-go`" @click="act(item)">{{ t(`creatorHub.today.${item.kind}.go`) }}</button>
            </div>
            <div v-if="!items.length && (unknown.samples.length || unknown.inbox.length)" class="ct-ok" data-testid="creator-hub-today-unknown">
              <b>{{ t('creatorHub.today.unknown.title') }}</b>
              <small v-if="unknown.samples.length">{{ t('creatorHub.today.unknown.samples', { names: names(unknown.samples) }) }}</small>
              <small v-if="unknown.inbox.length">{{ t('creatorHub.today.unknown.inbox', { names: names(unknown.inbox) }) }}</small>
              <button v-if="unknown.samples.length" class="vg-btn vg-btn--primary" :disabled="syncing" @click="emit('sync', unknown.samples)"><RefreshCw :size="14" :class="{ 'vg-spin': syncing }" />{{ t('creatorHub.shops.sync') }}</button>
              <button v-else class="vg-btn vg-btn--primary" @click="emit('go', 'reply')"><MessageCircle :size="14" />{{ t('creatorHub.today.unknown.openInbox') }}</button>
            </div>
            <div v-else-if="!items.length" class="ct-ok" data-testid="creator-hub-today-clear">
              <CircleCheck :size="34" class="is-success" />
              <b>{{ t('creatorHub.today.clear.title') }}</b>
              <small>{{ t('creatorHub.today.clear.desc') }}<template v-if="tomorrow"> {{ t('creatorHub.today.clear.tomorrow', { n: tomorrow }) }}</template></small>
              <button class="vg-btn vg-btn--primary" @click="emit('go', 'discover')"><Search :size="14" />{{ t('creatorHub.today.clear.go') }}</button>
            </div>
          </template>
        </section>

        <section class="vg-card" data-testid="creator-hub-today-auto">
          <div class="ct-head is-inner"><b>{{ t('creatorHub.today.auto.title') }}</b><span class="vg-muted">{{ t('creatorHub.today.auto.hint') }}</span></div>
          <div v-for="item in autos" :key="item.key" class="ct-auto">
            <component :is="item.icon" :size="16" />
            <div><b>{{ item.title }}</b><small>{{ item.sub }}</small><div v-if="item.bar != null" class="ct-bar"><i :style="{ width: `${item.bar}%` }" /></div></div>
          </div>
          <p v-if="props.rows && !autos.length" class="vg-muted ct-none">{{ t('creatorHub.today.auto.none') }}</p>
        </section>
      </div>

      <div class="ct-col">
        <ChTodayPicks v-if="canPick" :shop-id="shopId" :shops="shops" :tick="tick" :marks="marks" @invite="(rows) => emit('invite', rows)" @message="(rows) => emit('message', rows)" @detail="(target) => emit('detail', target)" />
      </div>
    </div>
    <section v-if="shops.length" class="vg-card vg-card--flush" data-testid="creator-hub-today-shops">
      <div class="ct-head">
        <b>{{ shops.length > 1 ? t('creatorHub.today.shops.title30', { n: shops.length }) : t('creatorHub.today.book.title') }}</b>
        <span v-if="canMoney && !report" class="vg-muted">{{ reportFailed ? t('creatorHub.common.loadFailed') : t('creatorHub.money.counting') }}</span>
        <span v-else-if="costGap" class="vg-muted">{{ costGap }}</span>
        <button v-if="canMoney" class="vg-link ct-head__right" data-testid="creator-hub-today-book-go" @click="emit('go', 'money')">{{ t('creatorHub.today.book.go') }}</button>
      </div>
      <div class="ch-table-scroll">
        <table class="vg-table vg-table--compact ct-shops">
          <thead>
            <tr>
              <th>{{ t('creatorHub.shops.colShop') }}</th>
              <template v-if="canMoney">
                <th class="num" :title="t('creatorHub.today.book.gmv')">{{ t('creatorHub.today.shops.colGmv') }}</th>
                <th class="num" :title="t('creatorHub.money.investSub')">{{ t('creatorHub.money.invest') }}</th>
                <th class="num">{{ t('creatorHub.money.net') }}</th>
                <th class="num" :title="t('creatorHub.money.rule')">{{ t('creatorHub.money.roi') }}</th>
                <th class="num" :title="t('creatorHub.own.hint')">{{ t('creatorHub.today.shops.sellers') }}</th>
              </template>
              <th class="num" :title="t('creatorHub.fulfillment.rateHint')">{{ t('creatorHub.find.rate.col') }}</th>
              <th class="num">{{ t('creatorHub.today.shops.review') }}</th>
              <th class="num">{{ t('creatorHub.today.shops.ship') }}</th>
              <th class="num">{{ t('creatorHub.today.shops.reply') }}</th>
              <th class="num">{{ t('creatorHub.today.shops.nudge') }}</th>
              <th>{{ t('creatorHub.shops.colLogin') }}</th>
              <th>{{ t('creatorHub.shops.colSync') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="shop in shops" :key="shop.id">
              <td><b>{{ shop.name }}</b></td>
              <template v-if="canMoney">
                <td class="num" :title="books[shop.id]?.gmvFull">{{ books[shop.id]?.gmv || '–' }}<small v-if="books[shop.id]?.own" :title="t('creatorHub.own.hint')">{{ books[shop.id].own }}</small></td>
                <td class="num" :title="books[shop.id]?.investFull">{{ books[shop.id]?.invest || '–' }}</td>
                <td class="num" :class="{ 'is-danger': books[shop.id]?.bad }" :title="books[shop.id]?.netFull">{{ books[shop.id]?.net || '–' }}</td>
                <td class="num">{{ books[shop.id]?.roi || '–' }}</td>
                <td class="num">{{ books[shop.id]?.sellers || '–' }}</td>
              </template>
              <td class="num">{{ rateText(rateOf(shop.id)) }}</td>
              <td v-for="(n, index) in cells(shop.id)" :key="index" class="num" :class="{ 'is-zero': !n }" :title="n == null ? t('creatorHub.today.shops.unknown') : ''">{{ n == null ? '–' : formatCount(n) }}</td>
              <td><span class="km-tag" :class="shop.loginState === 'valid' ? 'success' : shop.loginState === 'expired' ? 'danger' : 'warning'">{{ t(`creatorHub.login.${shop.loginState || 'none'}`) }}</span></td>
              <td class="ch-nowrap"><ChSyncTime :shop="shop" /></td>
            </tr>
          </tbody>
          <tfoot v-if="shops.length > 1">
            <tr data-testid="creator-hub-today-book">
              <td><b>{{ t('creatorHub.today.shops.total') }}</b></td>
              <template v-if="canMoney">
                <td class="num" :title="total?.gmvFull">{{ total?.gmv || '–' }}</td>
                <td class="num" :title="total?.investFull">{{ total?.invest || '–' }}</td>
                <td class="num" :class="{ 'is-danger': total?.bad }" :title="total?.netFull">{{ total?.net || '–' }}</td>
                <td class="num">{{ total?.roi || '–' }}</td>
                <td class="num">{{ total?.sellers || '–' }}</td>
              </template>
              <td class="num">{{ rateText(totalRate) }}</td>
              <td v-for="index in 4" :key="index" class="num">{{ sumOf(index - 1) }}</td>
              <td colspan="2" />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
    <ChSampleNudgeDialog :open="Boolean(nudging)" mode="send" :rows="nudging?.rows || []" :shops="shops" :shop="null" :nudge="nudging?.nudge || null" @close="nudging = null" @sent="onNudged" />
  </div>
</template>
