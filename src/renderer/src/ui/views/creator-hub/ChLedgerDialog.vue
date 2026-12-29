<script setup lang="ts">
// 达人一本账：成交 − 商品成本 − 平台扣费 − 样品 − 佣金 − 广告 = 净赚；按商品拆开看；和本店往来的时间线；下次怎么做。钱只算所选天数，和总览、名单同一口径。
import { computed, ref, watch } from 'vue'
import { ArrowUp, ArrowDown, BookOpen, Crown, Info, MessageCircle, Send, UserRound, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useChDialog } from './useChDialog'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import type { LedgerDetail, LedgerLevel, LedgerRow } from '../../../../../shared/creatorLedger'
import { brokenAvatars } from './brokenAvatars'
import { initialOf, creatorHubError, formatCount, formatDate, formatMoney, formatMoneyShort, formatPercent, shopMoney } from './creatorHubFormat'
import { timesText, useMoneyDays } from './creatorMoneyDays'

const props = defineProps<{ rowKey: string | null; shopId?: string; shops: CreatorHubShop[]; /** 名单重新算过就跟着重读 */ tick?: unknown; /** 总览里打开：只看账，不带邀约私信 */ plain?: boolean }>()
const emit = defineEmits<{
  close: []
  invite: [row: LedgerRow]
  message: [row: LedgerRow]
  repeat: [row: LedgerRow, on: boolean]
  profile: [row: LedgerRow]
  /** 改了等级：带上重新算过的这一行 */
  changed: [row: LedgerRow | null]
  notify: [text: string, tone: 'success' | 'error' | 'info']
}>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const days = useMoneyDays()
const detail = ref<LedgerDetail | null>(null)
const loading = ref(false)
let sequence = 0
async function load() {
  const mine = ++sequence
  if (!props.rowKey) { detail.value = null; loading.value = false; return }
  if (detail.value?.row.key !== props.rowKey) detail.value = null
  loading.value = true
  try {
    const value = await api.ledgerDetail({ shopId: props.shopId, key: props.rowKey, days: days.value })
    if (mine === sequence) detail.value = value
  } catch (error) {
    if (mine === sequence) emit('notify', creatorHubError(error, t), 'error')
  } finally {
    if (mine === sequence) loading.value = false
  }
}
watch(() => props.rowKey, load, { immediate: true })
watch(() => props.tick, () => { if (props.rowKey) void load() })

const row = computed(() => detail.value?.row || null)
const money = (value: number) => formatMoneyShort(value, shopMoney(props.shops, row.value?.shopId))
const full = (value: number) => formatMoney(value, shopMoney(props.shops, row.value?.shopId))
const sheet = computed(() => detail.value?.money)
const date = (at: number, full = false) => {
  const d = new Date(at)
  const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return full ? `${d.getFullYear()}-${md}` : md
}
const avgRate = computed(() => {
  const r = row.value
  return r && r.gmv > 0 ? r.commission / r.gmv : undefined
})
const levelMoved = computed(() => {
  const r = row.value
  if (!r?.levelPrev || r.levelPrev === r.level || !r.levelAt || Date.now() - r.levelAt > 14 * 86_400_000) return null
  return { up: r.levelPrev > r.level, from: r.levelPrev, to: r.level }
})
const stageTone: Record<string, string> = { todo: '', invited: 'vg-pill--blue', applied: 'vg-pill--blue', shipped: 'vg-pill--amber', posted: 'vg-pill--blue', ordered: 'vg-pill--green', longterm: 'vg-pill--green' }

async function setLevel(level: LedgerLevel | null) {
  if (!row.value) return
  try {
    await api.setLevel({ key: row.value.key, level })
    emit('notify', level ? t('creatorHub.ledger.dialog.levelSet', { level }) : t('creatorHub.ledger.dialog.levelAuto'), 'success')
    await load()
    emit('changed', row.value)
  } catch (error) {
    emit('notify', creatorHubError(error, t), 'error')
  }
}
async function toggleRepeat() {
  if (!row.value) return
  const on = !row.value.repeat
  emit('repeat', row.value, on)
  // 名单会重算再带动这里；总览里打开的没有名单，自己过一会重读
  if (props.plain) setTimeout(load, 600)
}

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close') })
</script>

<template>
  <Teleport to="body">
    <div v-if="rowKey" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog cl-book" role="dialog" aria-modal="true" data-testid="creator-hub-ledger-dialog">
        <div class="vg-dialog__head">
          <div v-if="row" class="vg-dialog__title cl-book__who">
            <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.avatar)" />
            <span v-else class="vg-avatar">{{ initialOf(row.nickname || row.handle) }}</span>
            <div>
              <h2>{{ row.nickname || row.handle }}</h2>
              <span class="co-who">@{{ row.handle }} · {{ t('creatorHub.samples.followers', { count: formatCount(row.followers) }) }}<template v-if="shops.length > 1"> · {{ shops.find((shop) => shop.id === row?.shopId)?.name }}</template></span>
            </div>
            <span class="vg-pill" :class="stageTone[row.stage]">{{ t(`creatorHub.ledger.stage.${row.stage}`) }}</span>
            <select class="cl-level-pick" :class="`is-${row.level.toLowerCase()}`" :value="row.levelManual || ''" :title="t('creatorHub.ledger.dialog.levelPick')" @change="setLevel((($event.target as HTMLSelectElement).value || null) as LedgerLevel | null)">
              <option value="">{{ t('creatorHub.ledger.dialog.levelAutoOption', { level: row.level }) }}</option>
              <option v-for="level in ['A', 'B', 'C']" :key="level" :value="level">{{ t('creatorHub.ledger.dialog.levelFixed', { level }) }}</option>
            </select>
            <span v-if="levelMoved" class="cl-move" :class="levelMoved.up ? 'is-up' : 'is-down'"><component :is="levelMoved.up ? ArrowUp : ArrowDown" :size="12" />{{ t('creatorHub.ledger.dialog.moved', levelMoved) }}</span>
          </div>
          <div v-else class="vg-dialog__title"><span class="vg-dialog__title-icon"><BookOpen :size="18" /></span><h2>{{ t('creatorHub.ledger.openBook') }}</h2></div>
          <button class="vg-icon-btn" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>

        <div class="vg-dialog__body cl-book__body">
          <div v-if="!detail" class="vg-empty"><p>{{ loading ? t('creatorHub.ledger.loading') : t('creatorHub.ledger.dialog.none') }}</p></div>
          <template v-else-if="row">
            <p class="vg-muted cl-book__range">{{ t('creatorHub.ledger.dialog.range', { start: formatDate(detail.range.start), end: formatDate(detail.range.end - 1) }) }}</p>
            <div class="cl-pl">
              <div><small>{{ t('creatorHub.ledger.dialog.gmv') }}</small><b :title="full(row.gmv)">{{ money(row.gmv) }}</b><span>{{ t('creatorHub.money.ordersCount', { n: formatCount(sheet?.orders || 0) }) }}</span></div>
              <div><small>− {{ t('creatorHub.money.productCost') }}</small><b :title="full(row.productCost)">{{ sheet?.missingGmv && !row.productCost ? '—' : money(row.productCost) }}</b><span v-if="sheet?.missingGmv" class="is-warn">{{ t('creatorHub.ledger.dialog.someMissing') }}</span></div>
              <div><small>− {{ t('creatorHub.money.fee') }}</small><b :title="full(row.fee)">{{ money(row.fee) }}</b><span v-if="sheet?.feeEst">{{ t('creatorHub.money.feeEst', { money: money(sheet.feeEst) }) }}</span></div>
              <div><small>− {{ t('creatorHub.ledger.dialog.sampleCost') }}</small><b :title="full(row.sampleCost)">{{ sheet?.missingSamples && !row.sampleCost ? '—' : money(row.sampleCost) }}</b><span v-if="sheet && sheet.missingSamples + sheet.missingShipping" class="is-warn">{{ t('creatorHub.money.lackCost') }}</span><span v-else>{{ t('creatorHub.ledger.pcsSample', { n: row.samples }) }}</span></div>
              <div><small>− {{ t('creatorHub.ledger.dialog.commission') }}</small><b :title="full(row.commission)">{{ money(row.commission) }}</b><span v-if="avgRate != null">{{ t('creatorHub.ledger.dialog.avgRate', { rate: formatPercent(avgRate) }) }}</span></div>
              <div><small>− {{ t('creatorHub.money.adSpend') }}</small><b :title="full(row.adSpend)">{{ money(row.adSpend) }}</b></div>
              <div class="is-net"><small>= {{ t(row.costMissing ? 'creatorHub.money.netMost' : 'creatorHub.money.net') }}</small><b :class="{ 'is-bad': row.net < 0 }" :title="full(row.net)">{{ money(row.net) }}</b><span v-if="row.costMissing" class="is-warn">{{ t('creatorHub.money.partial') }}</span></div>
              <div><small>{{ t('creatorHub.money.roi') }}</small><b :class="{ 'is-bad': row.roi != null && row.roi < 1 }">{{ timesText(row.roi) }}</b><span>{{ t(row.costMissing ? 'creatorHub.money.roiWait' : row.invest > 0 ? 'creatorHub.money.roiSub' : 'creatorHub.money.roiNoInvest') }}</span></div>
            </div>

            <table v-if="detail.products.length" class="vg-table vg-table--compact cl-prod">
              <thead><tr><th>{{ t('creatorHub.ledger.dialog.product') }}</th><th class="num">{{ t('creatorHub.ledger.col.samples') }}</th><th class="num">{{ t('creatorHub.ledger.dialog.videos') }}</th><th class="num">{{ t('creatorHub.ledger.dialog.orders') }}</th><th class="num">{{ t('creatorHub.ledger.col.gmv') }}</th><th class="num">{{ t('creatorHub.ledger.col.net') }}</th><th class="num">{{ t('creatorHub.money.col.roi') }}</th></tr></thead>
              <tbody>
                <tr v-for="item in detail.products" :key="item.productId">
                  <td>
                    <div class="cl-prod__item">
                      <img v-if="item.thumb && !brokenAvatars.has(item.thumb)" :src="item.thumb" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(item.thumb)" />
                      <span><b class="vg-ellipsis">{{ item.title }}</b><small v-if="item.commissionRate != null">{{ t('creatorHub.ledger.dialog.rate', { rate: formatPercent(item.commissionRate, 0) }) }}</small></span>
                    </div>
                  </td>
                  <td class="num">{{ item.samples }}</td>
                  <td class="num">{{ item.videos }}</td>
                  <td class="num">{{ formatCount(item.orders) }}</td>
                  <td class="num">{{ item.gmv ? money(item.gmv) : '–' }}</td>
                  <td class="num" :class="{ 'is-bad': item.net < 0 }" :title="full(item.net)">{{ item.costMissing && item.net > 0 ? t('creatorHub.money.atMost', { money: money(item.net) }) : money(item.net) }}</td>
                  <td class="num cl-roi">
                    <template v-if="item.samples && !item.videos && !item.orders"><small class="vg-muted">{{ t('creatorHub.ledger.dialog.noVideoYet') }}</small></template>
                    <span v-else-if="item.costMissing" class="km-tag neutral">{{ t('creatorHub.money.partial') }}</span>
                    <template v-else>{{ timesText(item.roi) }}</template>
                  </td>
                </tr>
              </tbody>
            </table>

            <ol class="cl-line">
              <li v-for="(event, i) in detail.timeline" :key="`${event.kind}-${i}`" class="is-done">
                <b>{{ t(`creatorHub.ledger.event.${event.kind}`) }}</b>
                <span>{{ date(event.at, i === 0) }}</span>
                <small v-if="event.kind === 'ship' && event.value">{{ money(event.value) }}</small>
                <small v-else-if="event.kind === 'order' && event.value">{{ money(event.value) }}</small>
              </li>
              <li class="is-next">
                <b>{{ t('creatorHub.ledger.event.next') }}</b>
                <span>{{ t('creatorHub.ledger.dialog.advice') }}</span>
                <small>{{ t(`creatorHub.ledger.next.${detail.next}`) }}</small>
              </li>
            </ol>
          </template>
        </div>

        <div class="vg-dialog__foot">
          <span class="vg-muted cl-book__note"><Info :size="14" />{{ t('creatorHub.ledger.dialog.costNote') }}</span>
          <div v-if="row" class="vg-dialog__foot-actions">
            <button v-if="!plain" class="vg-btn" @click="emit('profile', row)"><UserRound :size="14" />{{ t('creatorHub.ledger.dialog.profile') }}</button>
            <button v-if="!plain" class="vg-btn" :disabled="row.blocked" @click="emit('message', row)"><MessageCircle :size="14" />{{ t('creatorHub.ledger.message') }}</button>
            <button v-if="!plain" class="vg-btn" :disabled="row.blocked" @click="emit('invite', row)"><Send :size="14" />{{ t('creatorHub.ledger.dialog.inviteNew') }}</button>
            <button class="vg-btn" :class="{ 'vg-btn--primary': !row.repeat }" data-testid="creator-hub-ledger-repeat" @click="toggleRepeat"><Crown :size="14" />{{ row.repeat ? t('creatorHub.ledger.dialog.inRepeat') : t('creatorHub.ledger.addRepeat') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
