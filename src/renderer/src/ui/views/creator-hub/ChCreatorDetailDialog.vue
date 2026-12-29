<script setup lang="ts">
// 达人资料：开在右边，左边的名单照样能点，点下一位直接换人
import { computed, ref, watch } from 'vue'
import { can, isOwner } from '@/lib/teamAccess'
import { brokenAvatars } from './brokenAvatars'
import { Contact, ExternalLink, MessageCircle, MessageSquare, Package, PackageCheck, RefreshCw, Send, Star, UserSearch, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubContactStatus, CreatorHubCreatorDetail, CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { CREATOR_HUB_CONTACT_STATUSES } from '../../../../../shared/creatorHub'
import { normalizeVnPhone } from '../../../../../shared/creatorHubContacts'
import { POOL_WEIGHTS } from '../../../../../shared/creatorHubDiscovery'
import { askConfirm } from '@/lib/askUser'
import ChBreakEven from './ChBreakEven.vue'
import { useOwnAccounts } from './ownAccounts'
import { categoryNameLabel, creatorHubError, daysAgoText, fitReasonText, FIT_TONE, poolRowOf, videoTime, initialOf, formatCount, formatDate, formatDateTime, formatMoney, formatMoneyShort, formatPercent, rateTone, shopMoney, stageTone, type CreatorDetailTarget, type DetailSavePayload } from './creatorHubFormat'

const props = defineProps<{ target: CreatorDetailTarget | null; detail: CreatorHubCreatorDetail | null; loading: boolean; busy: boolean; knownTags: string[]; shopName?: string; shops?: CreatorHubShop[] }>()
// 这个达人所在店的币种
const currency = computed(() => shopMoney(props.shops || [], props.target?.shopId))
const money = (value: number) => formatMoney(value, currency.value)
const emit = defineEmits<{ close: []; save: [payload: DetailSavePayload]; star: [id: string, starred: boolean]; zalo: [typed: { zalo?: string; phone?: string }]; openBackend: []; invite: [row: CreatorHubPoolRow]; message: [row: CreatorHubPoolRow] }>()
const { t, locale } = useI18n()
const short = (value: number) => formatMoneyShort(value, currency.value)

const tagsText = ref('')
const note = ref('')
const blocked = ref(false)
const contactForm = ref({ zalo: '', phone: '', email: '', status: 'none' as CreatorHubContactStatus })
const contact = computed(() => props.detail?.contact)

const pool = computed(() => props.detail?.pool)
const crm = computed(() => props.detail?.crm)
const tier = computed(() => pool.value?.tier || crm.value?.tier)
const score = computed(() => pool.value?.score ?? crm.value?.score)

const snapshot = () => JSON.stringify([tagsText.value, note.value, blocked.value, contactForm.value])
const baseline = ref('')
let saved = ''
let shownKey = ''
watch(() => props.target, (target) => { if (!target) shownKey = '' })
watch(() => props.detail, (detail) => {
  if (!detail) return
  // 加星、发 Zalo 之后会重读一次：正在填还没保存的内容不能被冲掉
  const key = `${props.target?.shopId}:${props.target?.creatorId}`
  const now = snapshot()
  if (key === shownKey && now !== baseline.value && now !== saved) return
  shownKey = key
  // 达人库和往来记录里都没有的人，资料只在 profile 里
  const profile = detail.profile ?? detail.pool ?? detail.crm
  tagsText.value = (profile?.tags || []).join(', ')
  note.value = profile?.note ?? ''
  blocked.value = profile?.blocked ?? false
  contactForm.value = { zalo: detail.contact?.zalo || '', phone: detail.contact?.phone || '', email: detail.contact?.email || '', status: detail.contact?.status || 'none' }
  baseline.value = snapshot()
  saved = ''
}, { immediate: true })

/** 近 90 天净赚：和「达人投入和回报」同一本账 */
const account = ref<{ net: number; complete: boolean } | null>(null)
watch(() => props.target && `${props.target.shopId}:${props.target.creatorId}`, async (id) => {
  account.value = null
  const shopId = props.target?.shopId
  if (!id || !shopId) return
  try {
    const map = await window.api.tiktokCreatorHub.creatorMoneyMap({ shopId, days: 90 })
    if (props.target && `${props.target.shopId}:${props.target.creatorId}` === id) account.value = map.rows[id] || null
  } catch { /* 算不出就显示 - */ }
}, { immediate: true })
const platformStats = computed(() => {
  const row = pool.value
  if (!row) return []
  return [
    { key: 'followers', label: t('creatorHub.find.followers'), value: formatCount(row.followers) },
    { key: 'gmv', label: t('creatorHub.find.gmv30'), value: row.gmv != null ? short(row.gmv) : row.gmvRange || '-', full: row.gmv != null ? money(row.gmv) : '' },
    { key: 'units', label: t('creatorHub.discover.colUnits'), value: formatCount(row.unitsSold) },
    { key: 'engagement', label: t('creatorHub.discover.colEngagement'), value: formatPercent(row.engagementRate, 2) },
    { key: 'views', label: t('creatorHub.discover.colViews'), value: `${formatCount(row.avgViews)} / ${formatCount(row.medianViews)}` },
    { key: 'split', label: t('creatorHub.detail.videoLiveGmv'), value: `${row.videoGmv != null ? short(row.videoGmv) : '-'} / ${row.liveGmv != null ? short(row.liveGmv) : '-'}`, full: `${row.videoGmv != null ? money(row.videoGmv) : '-'} / ${row.liveGmv != null ? money(row.liveGmv) : '-'}` },
    { key: 'gpm', label: t('creatorHub.detail.videoGpm'), value: row.videoGpmMax ? `${short(row.videoGpmMin || 0)} - ${short(row.videoGpmMax)}` : '-', full: row.videoGpmMax ? `${money(row.videoGpmMin || 0)} - ${money(row.videoGpmMax)}` : '' },
    { key: 'live', label: t('creatorHub.detail.liveViewers'), value: formatCount(row.liveAvgViewers) },
  ]
})
/** 履约：平台给的 + 我们自己寄过的 */
const rate = computed(() => props.detail?.platformRate ?? pool.value?.platformFulfillmentRate)
const fulfillStats = computed(() => {
  const n = (value?: number) => t('creatorHub.detail.pieces', { n: value || 0 })
  const overdue = crm.value?.overdue ?? pool.value?.ourOverdue ?? 0
  return [
    { key: 'platform', label: t('creatorHub.detail.platformRate'), value: rate.value == null ? t('creatorHub.find.rate.unknown') : formatPercent(rate.value, 0), tone: rateTone(rate.value) },
    { key: 'sent', label: t('creatorHub.detail.weSent'), value: n(crm.value?.samplesShipped ?? pool.value?.ourSamples), tone: '' },
    { key: 'posted', label: t('creatorHub.detail.posted'), value: n(crm.value?.fulfilled ?? pool.value?.ourFulfilled), tone: '' },
    { key: 'overdue', label: t('creatorHub.detail.overdue'), value: n(overdue), tone: overdue ? 'red' : '' },
  ]
})
/** 和我们每家店的往来，一家一行 */
const linkLines = computed(() => (props.detail?.links || []).map((link) => {
  const parts: string[] = []
  if (link.orders) parts.push(t('creatorHub.find.export.rel.orders', { count: link.orders }))
  if (link.samples) parts.push(t('creatorHub.find.export.rel.samples', { count: link.samples }))
  if (link.invitedAt) parts.push(`${t('creatorHub.find.export.rel.invited')} ${formatDate(link.invitedAt)}`)
  if (link.messagedAt) parts.push(`${t('creatorHub.find.export.rel.messaged')} ${formatDate(link.messagedAt)}`)
  return { id: link.shopId, name: link.shopName, text: parts.join(' · ') }
}).filter((line) => line.text))
const parts = computed(() => {
  const row = pool.value
  if (!row) return []
  return (['sales', 'content', 'account', 'history'] as const).map((key) => ({ key, label: t(`creatorHub.detail.part.${key}`), value: row.parts[key], max: POOL_WEIGHTS[key] }))
})
const historyStats = computed(() => {
  const detail = props.detail
  if (!detail) return []
  const row = crm.value
  return [
    { key: 'samples', label: t('creatorHub.fulfillment.colShipped'), value: String(row?.samplesShipped ?? pool.value?.ourSamples ?? 0) },
    { key: 'rate', label: t('creatorHub.fulfillment.colRate'), value: formatPercent(row?.fulfillmentRate ?? pool.value?.ourFulfillmentRate), tone: rateTone(row?.fulfillmentRate ?? pool.value?.ourFulfillmentRate) },
    { key: 'gmv', label: t('creatorHub.overview.gmv'), value: short(row?.gmv || 0), full: money(row?.gmv || 0) },
    { key: 'orders', label: t('creatorHub.detail.orders'), value: `${detail.orders.count} / ${short(detail.orders.amount)}`, full: money(detail.orders.amount) },
    { key: 'commission', label: t('creatorHub.overview.commission'), value: short(detail.orders.commission), full: money(detail.orders.commission) },
    { key: 'net', label: t('creatorHub.samples.effect.colNet90'), value: !account.value ? '-' : account.value.complete ? short(account.value.net) : t('creatorHub.samples.effect.incomplete'), tone: account.value?.complete && account.value.net < 0 ? 'red' : undefined },
  ]
})

/** 自己的号：点一下马上存，不用再按保存 */
const { isOwn, setOwn } = useOwnAccounts()
const own = computed(() => Boolean(props.target && isOwn(props.target)))
const canOwn = can('tiktokCreatorHub.setOwnAccount')
const ownBusy = ref(false)
const ownFailed = ref('')
watch(() => props.target, () => { ownFailed.value = '' })
async function toggleOwn() {
  const target = props.target
  if (!target || ownBusy.value || !canOwn) return
  ownBusy.value = true
  ownFailed.value = ''
  try { await setOwn({ shopId: target.shopId, creatorId: target.creatorId, handle: target.handle, own: !own.value }) } catch (error) { ownFailed.value = creatorHubError(error, t) } finally { ownBusy.value = false }
}
/** 算几单回本用哪款：最近寄过的那款；没寄过就按店里卖得最好的 */
const evenProduct = computed(() => [...(props.detail?.samples || [])].sort((a, b) => b.createdAt - a.createdAt)[0])
function openProfile() {
  const handle = props.target?.handle
  if (handle) void window.api.shell.openExternal(`https://www.tiktok.com/@${encodeURIComponent(handle)}`)
}
function openVideo(itemId: string) {
  const handle = props.target?.handle
  if (handle && itemId) void window.api.shell.openExternal(`https://www.tiktok.com/@${encodeURIComponent(handle)}/video/${encodeURIComponent(itemId)}`)
}
function addTag(tag: string) {
  const tags = tagsText.value.split(/[,，]/).map((item) => item.trim()).filter(Boolean)
  if (!tags.includes(tag)) tags.push(tag)
  tagsText.value = tags.join(', ')
}
function save() {
  saved = snapshot()
  emit('save', { tags: tagsText.value.split(/[,，]/).map((item) => item.trim()).filter(Boolean), note: note.value, blocked: blocked.value, contact: { ...contactForm.value } })
}
const hasMarketId = computed(() => /^\d+$/.test(props.target?.creatorId || ''))
const zaloReady = computed(() => Boolean(normalizeVnPhone(contactForm.value.zalo) || normalizeVnPhone(contactForm.value.phone)))

const dirty = computed(() => snapshot() !== baseline.value)
const isDirty = () => Boolean(shownKey) && dirty.value
const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => props.busy, dirty: isDirty })
/** 换下一位之前：正在保存就先等着，填了没保存的问一句 */
async function canLeave() {
  if (props.busy) return false
  return !isDirty() || askConfirm(t('creatorHub.discard.text'), { title: t('creatorHub.discard.title'), ok: t('creatorHub.discard.ok'), danger: true })
}
defineExpose({ canLeave, isDirty })

const contactEl = ref<HTMLElement | null>(null)
function outreach(kind: 'invite' | 'message') {
  const target = props.target
  if (!target) return
  const row = pool.value || poolRowOf({ shopId: target.shopId, creatorId: target.creatorId, handle: target.handle, nickname: target.nickname, avatar: target.avatar, followers: crm.value?.followers || 0, tags: crm.value?.tags || [], blocked: blocked.value, ourSamples: crm.value?.samplesShipped || 0, ourGmv: crm.value?.gmv || 0 })
  const full = target.fit ? { ...row, fit: target.fit } : row
  if (kind === 'invite') emit('invite', full)
  else emit('message', full)
}
</script>

<template>
  <Teleport to="body">
    <div v-if="target" class="vg-scope ch-side">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog ch-detail" role="dialog" :aria-label="target.nickname || target.handle" data-testid="creator-hub-detail-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <img v-if="target.avatar && !brokenAvatars.has(target.avatar)" class="vg-avatar ch-detail__avatar" :src="target.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(target.avatar)" />
            <span v-else class="vg-avatar ch-detail__avatar">{{ initialOf(target.nickname || target.handle) }}</span>
            <div class="ch-detail__who">
              <h2 :title="target.nickname || target.handle">{{ target.nickname || target.handle }}</h2>
              <p class="vg-ellipsis">
                @{{ target.handle }}<template v-if="pool?.level"> · Lv.{{ pool.level }}</template><template v-if="shopName"> · {{ shopName }}</template>
              </p>
            </div>
          </div>
          <div class="ch-detail__tools">
            <button v-if="pool" class="vg-icon-btn" :class="{ 'is-active': pool.starred }" :title="pool.starred ? t('creatorHub.discover.unstar') : t('creatorHub.discover.star')" :aria-label="pool.starred ? t('creatorHub.discover.unstar') : t('creatorHub.discover.star')" data-testid="creator-hub-detail-star" @click="emit('star', pool.id, !pool.starred)"><Star :size="15" /></button>
            <button class="vg-icon-btn" :title="t('creatorHub.detail.openProfile')" :aria-label="t('creatorHub.detail.openProfile')" @click="openProfile"><ExternalLink :size="15" /></button>
            <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
          </div>
        </div>

        <div class="vg-dialog__body">
          <div v-if="loading && !detail" class="vg-empty"><RefreshCw :size="20" class="vg-spin" /></div>
          <template v-else-if="detail">
            <div class="vg-row ch-detail__badges">
              <span v-if="own" class="km-tag neutral" :title="t('creatorHub.own.hint')">{{ t('creatorHub.own.tag') }}</span>
              <span v-if="target.fit" class="km-tag" :class="FIT_TONE[target.fit.level]">{{ t(`creatorHub.find.fit.${target.fit.level}`) }}</span>
              <span v-if="target.fit" class="ch-detail__why">{{ fitReasonText(target.fit, t, locale) }}</span>
              <span v-if="tier" class="km-tag" :class="tier === 'A' ? 'success' : tier === 'B' ? 'info' : tier === 'C' ? 'warning' : 'danger'">{{ tier }} · {{ score }}</span>
              <span v-for="name in pool?.categories || []" :key="name" class="km-tag neutral">{{ categoryNameLabel(name, t) }}</span>
              <span v-if="pool?.invitedIn90d" class="km-tag warning">{{ t('creatorHub.discover.invited') }}</span>
              <span v-if="pool?.collaborated" class="km-tag info">{{ t('creatorHub.discover.collaborated') }}</span>
              <span v-if="pool && detail.inLibrary === false" class="vg-muted ch-small">{{ t('creatorHub.detail.notSaved') }}</span>
            </div>

            <section class="ch-detail__section" data-testid="creator-hub-detail-fulfill">
              <h3 class="ch-detail__title" :title="t('creatorHub.find.rate.tip')"><PackageCheck :size="15" />{{ t('creatorHub.detail.fulfillTitle') }}</h3>
              <div class="ch-detail__nums">
                <div v-for="item in fulfillStats" :key="item.key"><small>{{ item.label }}</small><b class="vg-num" :class="item.tone && `ch-tone-${item.tone}`">{{ item.value }}</b></div>
              </div>
            </section>

            <section v-if="pool" class="ch-detail__section">
              <h3 class="ch-detail__title"><UserSearch :size="15" />{{ t('creatorHub.detail.platformTitle') }}<small class="vg-muted">{{ t('creatorHub.detail.seenAt', { time: formatDate(pool.lastSeenAt) }) }}</small></h3>
              <div class="ch-detail__nums">
                <div v-for="item in platformStats" :key="item.key" :title="item.full"><small>{{ item.label }}</small><b class="vg-num">{{ item.value }}</b></div>
              </div>
              <dl class="vg-kv ch-detail__kv">
                <dt>{{ t('creatorHub.detail.audience') }}</dt>
                <dd>{{ pool.topGender ? `${pool.topGender.key} ${pool.topGender.share != null ? formatPercent(pool.topGender.share, 0) : ''}` : '-' }}<template v-if="pool.topAges.length"> · {{ pool.topAges.join(', ') }}</template></dd>
                <template v-if="pool.sources.length"><dt>{{ t('creatorHub.detail.sources') }}</dt>
                <dd><span v-for="source in pool.sources" :key="source" class="vg-chip ch-detail__source">{{ source }}</span></dd></template>
              </dl>
              <h4 class="ch-detail__subtitle">{{ t('creatorHub.detail.topVideos') }}</h4>
              <div v-if="pool.topVideos.length" class="vg-list">
                <button v-for="video in pool.topVideos" :key="video.itemId" class="vg-list__item vg-list__item--button" @click="openVideo(video.itemId)">
                  <div class="vg-list__main">
                    <span class="vg-list__title">{{ video.title || video.itemId }}</span>
                    <span class="vg-list__sub"><template v-if="videoTime(video)">{{ daysAgoText(videoTime(video), t) }} · </template>{{ t('creatorHub.detail.videoStats', { plays: formatCount(video.plays), likes: formatCount(video.likes) }) }}<template v-if="video.products.length"> · {{ video.products.join(', ') }}</template></span>
                  </div>
                  <ExternalLink :size="13" class="vg-muted" />
                </button>
              </div>
              <p v-else class="vg-muted ch-small">{{ t('creatorHub.detail.noVideos') }}</p>
              <h4 class="ch-detail__subtitle">{{ t('creatorHub.detail.scoreTitle') }}</h4>
              <div class="ch-funnel">
                <div v-for="item in parts" :key="item.key" class="ch-funnel__row">
                  <span class="ch-funnel__label">{{ item.label }}</span>
                  <div class="ch-funnel__track"><div class="ch-funnel__bar" :style="{ width: `${Math.max(3, (item.value / item.max) * 100)}%` }" /></div>
                  <span class="ch-funnel__value vg-num">{{ item.value }}</span>
                  <span class="ch-funnel__rate vg-muted vg-num">/ {{ item.max }}</span>
                </div>
              </div>
            </section>

            <section class="ch-detail__section">
              <h3 class="ch-detail__title"><Package :size="15" />{{ t('creatorHub.detail.historyTitle') }}</h3>
              <div class="ch-detail__nums">
                <div v-for="item in historyStats" :key="item.key" :title="item.full"><small>{{ item.label }}</small><b class="vg-num" :class="item.tone && `ch-tone-${item.tone}`">{{ item.value }}</b></div>
              </div>
              <p class="ch-small ch-detail__even"><ChBreakEven :shop-id="target.shopId" :product-id="evenProduct?.productId" :title="evenProduct?.productTitle" /></p>
              <dl v-if="linkLines.length" class="vg-kv ch-detail__kv" data-testid="creator-hub-detail-links"><template v-for="line in linkLines" :key="line.id"><dt>{{ line.name }}</dt><dd>{{ line.text }}</dd></template></dl>
              <p v-if="!detail.samples.length && !detail.videos.length && !detail.orders.count" class="vg-muted ch-small">{{ t('creatorHub.detail.noHistory') }}</p>
              <div v-else class="ch-detail__grid">
                <div class="vg-table-wrap ch-detail__table">
                  <table class="vg-table vg-table--compact">
                    <thead><tr><th>{{ t('creatorHub.samples.colProduct') }}</th><th>{{ t('creatorHub.samples.colStage') }}</th><th>{{ t('creatorHub.samples.colApplied') }}</th></tr></thead>
                    <tbody>
                      <tr v-for="sample in detail.samples.slice(0, 20)" :key="sample.id">
                        <td><span class="vg-ellipsis ch-detail__cell" :title="sample.productTitle">{{ sample.productTitle || sample.productId }}</span></td>
                        <td><span class="vg-pill" :class="stageTone(sample.stage) && `vg-pill--${stageTone(sample.stage)}`">{{ t(`creatorHub.stage.${sample.stage}`) }}</span></td>
                        <td class="vg-muted ch-nowrap">{{ formatDate(sample.createdAt) }}</td>
                      </tr>
                      <tr v-if="!detail.samples.length"><td colspan="3" class="vg-table__empty">{{ t('creatorHub.detail.noSamples') }}</td></tr>
                    </tbody>
                  </table>
                </div>
                <div class="vg-table-wrap ch-detail__table">
                  <table class="vg-table vg-table--compact">
                    <thead><tr><th>{{ t('creatorHub.videos.colVideo') }}</th><th class="num">GMV</th><th class="num">{{ t('creatorHub.videos.colViews') }}</th></tr></thead>
                    <tbody>
                      <tr v-for="video in detail.videos.slice(0, 20)" :key="video.id">
                        <td><button class="vg-link ch-detail__cell vg-ellipsis" :title="video.title" @click="openVideo(video.itemId)">{{ video.title || video.itemId }}</button></td>
                        <td class="num">{{ money(video.gmv) }}</td>
                        <td class="num">{{ formatCount(video.views) }}</td>
                      </tr>
                      <tr v-if="!detail.videos.length"><td colspan="3" class="vg-table__empty">{{ t('creatorHub.detail.noShopVideos') }}</td></tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            <section ref="contactEl" class="ch-detail__section" data-testid="creator-hub-detail-contact">
              <h3 class="ch-detail__title"><Contact :size="15" />{{ t('creatorHub.contact.title') }}</h3>
              <div class="vg-row">
                <button class="vg-btn vg-btn--sm vg-btn--outline" :disabled="!zaloReady" data-testid="creator-hub-detail-zalo" @click="emit('zalo', { zalo: contactForm.zalo, phone: contactForm.phone })"><MessageCircle :size="13" />{{ t('creatorHub.contact.zaloAction') }}</button>
                <button v-if="isOwner()" class="vg-btn vg-btn--sm vg-btn--outline" :disabled="!hasMarketId" @click="emit('openBackend')"><ExternalLink :size="13" />{{ t('creatorHub.contact.openBackend') }}</button>
                <span v-if="contact?.contactInfoAvailable" class="vg-pill vg-pill--blue">{{ t('creatorHub.contact.onBackend') }}</span>
              </div>
              <div class="vg-form-grid ch-contact-grid">
                <div class="vg-field">
                  <label for="ch-contact-zalo">Zalo</label>
                  <input id="ch-contact-zalo" v-model="contactForm.zalo" class="vg-input" inputmode="tel" :placeholder="t('creatorHub.zalo.numberPlaceholder')" />
                </div>
                <div class="vg-field">
                  <label for="ch-contact-phone">{{ t('creatorHub.contact.phone') }}</label>
                  <input id="ch-contact-phone" v-model="contactForm.phone" class="vg-input" inputmode="tel" />
                </div>
                <div class="vg-field">
                  <label for="ch-contact-email">Email</label>
                  <input id="ch-contact-email" v-model="contactForm.email" class="vg-input" type="email" />
                </div>
                <div class="vg-field">
                  <label for="ch-contact-status">{{ t('creatorHub.contact.statusLabel') }}</label>
                  <select id="ch-contact-status" v-model="contactForm.status" class="vg-select">
                    <option v-for="status in CREATOR_HUB_CONTACT_STATUSES" :key="status" :value="status">{{ t(`creatorHub.contact.status.${status}`) }}</option>
                  </select>
                </div>
              </div>
              <p class="vg-muted ch-small">{{ contact?.bioFetchedAt ? t('creatorHub.contact.bio', { bio: contact.bio || '-' }) : t('creatorHub.contact.bioNotFetched') }}</p>
              <div v-if="contact?.log.length" class="vg-list ch-contact-log">
                <div v-for="(entry, index) in contact.log.slice(0, 5)" :key="index" class="vg-list__item">
                  <span class="vg-chip">{{ entry.channel }}</span>
                  <span class="vg-list__main"><span class="vg-list__sub">{{ formatDateTime(entry.at) }}<template v-if="entry.note"> · {{ entry.note }}</template></span></span>
                </div>
              </div>
            </section>

            <section class="ch-detail__section">
              <h3 class="ch-detail__title">{{ t('creatorHub.detail.profileTitle') }}</h3>
              <div class="vg-form-grid">
                <div class="vg-field">
                  <label for="ch-detail-tags">{{ t('creatorHub.crm.tags') }}</label>
                  <input id="ch-detail-tags" v-model="tagsText" class="vg-input" :placeholder="t('creatorHub.crm.tagsPlaceholder')" />
                  <div v-if="knownTags.length" class="vg-row">
                    <button v-for="tag in knownTags" :key="tag" class="vg-chip ch-chip-btn" type="button" @click="addTag(tag)">+ {{ tag }}</button>
                  </div>
                </div>
                <div class="vg-field">
                  <label for="ch-detail-note">{{ t('creatorHub.crm.note') }}</label>
                  <textarea id="ch-detail-note" v-model="note" class="vg-textarea" rows="3" maxlength="500" :placeholder="t('creatorHub.crm.notePlaceholder')" />
                </div>
              </div>
              <label class="vg-switch" :class="{ 'is-on': blocked }" @click.prevent="blocked = !blocked">
                <span class="vg-switch__track" />{{ t('creatorHub.crm.blocked') }}<small>{{ t('creatorHub.crm.blockedHint') }}</small>
              </label>
              <label class="vg-switch" :class="{ 'is-on': own }" data-testid="creator-hub-detail-own" @click.prevent="toggleOwn">
                <span class="vg-switch__track" />{{ t('creatorHub.own.mark') }}<small>{{ t('creatorHub.own.hint') }}</small>
              </label>
              <p v-if="ownFailed" class="is-error ch-small" role="alert">{{ ownFailed }}</p>
            </section>
          </template>
        </div>

        <div class="vg-dialog__foot">
          <button type="button" class="vg-link" :disabled="!detail" data-testid="creator-hub-detail-edit" @click="contactEl?.scrollIntoView({ block: 'start', behavior: 'smooth' })">{{ t('creatorHub.detail.editProfile') }}</button>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" :class="dirty && detail ? 'vg-btn--primary' : 'vg-btn--outline'" :disabled="busy || !detail" data-testid="creator-hub-detail-save" @click="save">{{ t('creatorHub.actions.save') }}</button>
            <button class="vg-btn vg-btn--outline" :disabled="!detail || !hasMarketId" data-testid="creator-hub-detail-message" @click="outreach('message')"><MessageSquare :size="14" />{{ t('creatorHub.outreach.bar.message') }}</button>
            <button class="vg-btn" :class="dirty && detail ? 'vg-btn--outline' : 'vg-btn--primary'" :disabled="!detail || !hasMarketId" data-testid="creator-hub-detail-invite" @click="outreach('invite')"><Send :size="14" />{{ t('creatorHub.outreach.bar.invite') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
