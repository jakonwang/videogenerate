<script setup lang="ts">
// 阶段看板：七列（待联系 → 长期合作），每列人数、到下一步的转化率、最近的几个人；卡住的人给一键处理。
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { ledgerBoard, type LedgerRow, type LedgerStage, type LedgerStuck } from '../../../../../shared/creatorLedger'
import { brokenAvatars } from './brokenAvatars'
import { initialOf, formatCount, formatMoneyShort, shopMoney, sumMoney } from './creatorHubFormat'
import { timesText } from './creatorMoneyDays'

const props = defineProps<{ rows: LedgerRow[]; shops: CreatorHubShop[] }>()
const emit = defineEmits<{ open: [key: string]; stuck: [kind: LedgerStuck, rows: LedgerRow[]]; invite: [rows: LedgerRow[]] }>()
const { t } = useI18n()

const DAY = 86_400_000
const now = Date.now()
const columns = computed(() => ledgerBoard(props.rows, now))
const dot: Record<LedgerStage, string> = { todo: 'var(--km-chart-5)', invited: 'var(--km-chart-2)', applied: 'var(--km-chart-3)', shipped: 'var(--km-chart-4)', posted: 'var(--km-chart-2)', ordered: 'var(--km-chart-1)', longterm: 'var(--km-chart-1)' }

const money = (row: LedgerRow, value: number) => formatMoneyShort(value, shopMoney(props.shops, row.shopId))
const days = (at?: number) => (at ? Math.max(0, Math.floor((now - at) / DAY)) : 0)
const stuckRows = (kind: LedgerStuck) => props.rows.filter((row) => {
  if (kind === 'staleInvite') return row.stage === 'invited' && days(row.stageSince) > 14
  if (kind === 'acceptedNoSample') return row.stage === 'applied'
  return row.stage === 'shipped' && row.noVideo > 0
})
const monthText = (stage: LedgerStage) => {
  const list = props.rows.filter((row) => row.stage === stage)
  const out = sumMoney(list, (row) => row.gmv30, (row) => row.shopId, props.shops)
  return formatMoneyShort(out.value, out.currency)
}
const late = (row: LedgerRow) => row.stage === 'shipped' && row.noVideo > 0
/** 卡片下面那一行：左边说情况，右边一个数 */
function line(row: LedgerRow): [string, string] {
  switch (row.stage) {
    case 'todo': return [row.tags[0] ? t('creatorHub.ledger.board.tag', { tag: row.tags[0] }) : t('creatorHub.ledger.board.notContacted'), '']
    case 'invited': return [t('creatorHub.ledger.board.invitedDays', { n: days(row.stageSince) }), row.replied ? t('creatorHub.ledger.board.replied') : '']
    case 'applied': return [t('creatorHub.ledger.board.appliedDays', { n: days(row.stageSince) }), t('creatorHub.ledger.board.waitShip')]
    case 'shipped': return late(row) ? [t('creatorHub.ledger.board.lateVideo', { n: row.noVideo }), ''] : [t('creatorHub.ledger.board.shippedDays', { n: days(row.stageSince) }), '']
    case 'posted': return [t('creatorHub.ledger.board.videos', { n: row.videos }), t('creatorHub.ledger.board.noOrder')]
    case 'ordered': return [money(row, row.gmv), row.roi != null ? t('creatorHub.ledger.board.roi', { n: timesText(row.roi) }) : '']
    default: return [t('creatorHub.ledger.board.level', { level: row.level }), money(row, row.gmv30 || row.gmv)]
  }
}
</script>

<template>
  <div class="cl-board" data-testid="creator-hub-ledger-boardview">
    <section v-for="col in columns" :key="col.stage" class="cl-col">
      <header class="cl-col__head">
        <i :style="{ background: dot[col.stage] }" />
        <b>{{ t(`creatorHub.ledger.stage.${col.stage}`) }}</b>
        <span>{{ formatCount(col.count) }}</span>
      </header>
      <div class="cl-col__rate">
        <template v-if="col.stage === 'todo'">{{ t('creatorHub.ledger.board.todoHint') }}</template>
        <template v-else-if="col.stage === 'longterm'">{{ t('creatorHub.ledger.board.month') }} <b>{{ monthText('longterm') }}</b></template>
        <template v-else-if="col.rate != null">{{ t(`creatorHub.ledger.board.rate.${col.stage}`) }} <b>{{ Math.round(col.rate * 100) }}%</b></template>
        <template v-else>&nbsp;</template>
      </div>
      <div class="cl-col__body">
        <button v-for="row in col.top" :key="row.key" class="cl-card" :class="{ 'is-late': late(row), 'is-good': col.stage === 'ordered' || col.stage === 'longterm' }" @click="emit('open', row.key)">
          <span class="cl-card__who">
            <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.avatar)" />
            <span v-else class="vg-avatar">{{ initialOf(row.nickname || row.handle) }}</span>
            <span><b>{{ row.nickname || row.handle }}</b><small>{{ t('creatorHub.samples.followers', { count: formatCount(row.followers) }) }}</small></span>
          </span>
          <span class="cl-card__line"><span :class="{ 'is-warn': late(row) }">{{ line(row)[0] }}</span><em>{{ line(row)[1] }}</em></span>
        </button>
        <div v-if="col.stuck" class="cl-stuck">
          <span>{{ t(`creatorHub.ledger.board.stuck.${col.stuck.kind}`, { n: formatCount(col.stuck.count) }) }}</span>
          <button class="vg-btn vg-btn--sm" :data-testid="`creator-hub-ledger-stuck-${col.stuck.kind}`" @click="emit('stuck', col.stuck.kind, stuckRows(col.stuck.kind))">{{ t(`creatorHub.ledger.board.fix.${col.stuck.kind}`) }}</button>
        </div>
      </div>
      <footer class="cl-col__foot">
        <button v-if="col.stage === 'todo' && col.count" class="cl-link" @click="emit('invite', rows.filter((row) => row.stage === 'todo'))">{{ t('creatorHub.ledger.board.moreInvite', { n: formatCount(Math.max(0, col.count - col.top.length)) }) }}</button>
        <span v-else-if="col.count > col.top.length">{{ t('creatorHub.ledger.board.more', { n: formatCount(col.count - col.top.length) }) }}</span>
      </footer>
    </section>
  </div>
</template>
