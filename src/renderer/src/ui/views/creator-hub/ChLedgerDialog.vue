<script setup lang="ts">
// 达人一本账：带来成交 − 商品成本 − 样品成本 − 佣金 = 净赚；按商品拆开看；和本店往来的时间线；下次怎么做。
import { computed, ref, watch } from 'vue'
import { ArrowUp, ArrowDown, BookOpen, Crown, Info, MessageCircle, Send, UserRound, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import type { LedgerDetail, LedgerLevel, LedgerRow } from '../../../../../shared/creatorLedger'
import { brokenAvatars } from './brokenAvatars'
import { creatorHubError, formatCount, formatMoneyShort, formatPercent, shopMoney } from './creatorHubFormat'

const props = defineProps<{ rowKey: string | null; shopId?: string; shops: CreatorHubShop[] }>()
const emit = defineEmits<{
  close: []
  invite: [row: LedgerRow]
  message: [row: LedgerRow]
  repeat: [row: LedgerRow, on: boolean]
  profile: [row: LedgerRow]
  changed: []
  notify: [text: string, tone: 'success' | 'error' | 'info']
}>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const detail = ref<LedgerDetail | null>(null)
const loading = ref(false)
async function load() {
  if (!props.rowKey) { detail.value = null; return }
  loading.value = true
  try {
    detail.value = await api.ledgerDetail({ shopId: props.shopId, key: props.rowKey })
  } catch (error) {
    emit('notify', creatorHubError(error, t), 'error')
  } finally {
    loading.value = false
  }
}
watch(() => props.rowKey, load, { immediate: true })

const row = computed(() => detail.value?.row || null)
const money = (value: number) => formatMoneyShort(value, shopMoney(props.shops, row.value?.shopId))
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
    emit('changed')
  } catch (error) {
    emit('notify', creatorHubError(error, t), 'error')
  }
}
async function toggleRepeat() {
  if (!row.value) return
  emit('repeat', row.value, !row.value.repeat)
  setTimeout(load, 400)
}
</script>

<template>
  <Teleport to="body">
    <div v-if="rowKey" class="vg-scope vg-backdrop" @click.self="emit('close')">
      <div class="vg-dialog cl-book" role="dialog" aria-modal="true" data-testid="creator-hub-ledger-dialog">
        <div class="vg-dialog__head">
          <div v-if="row" class="vg-dialog__title cl-book__who">
            <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.avatar)" />
            <span v-else class="vg-avatar">{{ (row.nickname || row.handle || '?').slice(0, 1) }}</span>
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
          <button class="vg-icon-btn" :aria-label="t('creatorHub.actions.close')" @click="emit('close')"><X :size="16" /></button>
        </div>

        <div class="vg-dialog__body cl-book__body">
          <div v-if="!detail" class="vg-empty"><p>{{ loading ? t('creatorHub.ledger.loading') : t('creatorHub.ledger.dialog.none') }}</p></div>
          <template v-else-if="row">
            <div class="cl-pl">
              <div><small>{{ t('creatorHub.ledger.dialog.gmv') }}</small><b>{{ money(row.gmv) }}</b></div>
              <div><small>− {{ t('creatorHub.ledger.dialog.productCost') }}</small><b>{{ money(row.productCost) }}</b><span v-if="row.costMissing" class="is-warn">{{ t('creatorHub.ledger.dialog.someMissing') }}</span></div>
              <div><small>− {{ t('creatorHub.ledger.dialog.sampleCost') }}</small><b>{{ money(row.sampleCost) }}</b><span>{{ t('creatorHub.ledger.pcsSample', { n: row.samplesShipped }) }}</span></div>
              <div><small>− {{ t('creatorHub.ledger.dialog.commission') }}</small><b>{{ money(row.commission) }}</b><span v-if="avgRate != null">{{ t('creatorHub.ledger.dialog.avgRate', { rate: formatPercent(avgRate) }) }}</span></div>
              <div class="is-net"><small>= {{ t('creatorHub.ledger.dialog.net') }}</small><b :class="row.net >= 0 ? 'is-good' : 'is-bad'">{{ money(row.net) }}</b></div>
              <div><small>{{ t('creatorHub.ledger.dialog.roi') }}</small><b class="is-good">{{ row.roi != null ? t('creatorHub.ledger.times', { n: row.roi.toFixed(1) }) : '-' }}</b><span v-if="row.roi != null">{{ t('creatorHub.ledger.dialog.roiHint', { n: row.roi.toFixed(1) }) }}</span></div>
            </div>

            <table v-if="detail.products.length" class="vg-table vg-table--compact cl-prod">
              <thead><tr><th>{{ t('creatorHub.ledger.dialog.product') }}</th><th class="num">{{ t('creatorHub.ledger.col.samples') }}</th><th class="num">{{ t('creatorHub.ledger.dialog.videos') }}</th><th class="num">{{ t('creatorHub.ledger.dialog.orders') }}</th><th class="num">{{ t('creatorHub.ledger.col.gmv') }}</th><th class="num">{{ t('creatorHub.ledger.col.net') }}</th><th class="num">{{ t('creatorHub.ledger.col.roi') }}</th></tr></thead>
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
                  <td class="num" :class="item.net >= 0 ? 'is-good' : 'is-bad'">{{ money(item.net) }}</td>
                  <td class="num cl-roi">
                    <template v-if="item.samples && !item.videos && !item.orders"><b class="is-bad">0</b> <small class="vg-muted">{{ t('creatorHub.ledger.dialog.noVideoYet') }}</small></template>
                    <template v-else>{{ item.roi != null ? `${item.roi >= 100 ? Math.round(item.roi) : item.roi.toFixed(1)}×` : '-' }}</template>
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
            <button class="vg-btn" @click="emit('profile', row)"><UserRound :size="14" />{{ t('creatorHub.ledger.dialog.profile') }}</button>
            <button class="vg-btn" :disabled="row.blocked" @click="emit('message', row)"><MessageCircle :size="14" />{{ t('creatorHub.ledger.message') }}</button>
            <button class="vg-btn" :disabled="row.blocked" @click="emit('invite', row)"><Send :size="14" />{{ t('creatorHub.ledger.dialog.inviteNew') }}</button>
            <button class="vg-btn" :class="{ 'vg-btn--primary': !row.repeat }" data-testid="creator-hub-ledger-repeat" @click="toggleRepeat"><Crown :size="14" />{{ row.repeat ? t('creatorHub.ledger.dialog.inRepeat') : t('creatorHub.ledger.addRepeat') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
