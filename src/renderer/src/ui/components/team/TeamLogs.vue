<script setup lang="ts">
/** 操作记录：谁、什么时候、对哪家店做了什么、成没成功 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, Download, History, LoaderCircle } from 'lucide-vue-next'
import { TEAM_FEATURES, type TeamLogEntry, type TeamLogPage, type TeamLogQuery, type TeamLogResult, type TeamOverview } from '../../../../../shared/cloud/team'
import KmPager from '../km/KmPager.vue'
import KmStatusFilter, { type KmStatus } from '../km/KmStatusFilter.vue'
import UiSkeleton from '../UiSkeleton.vue'
import TeamAvatar from './TeamAvatar.vue'
import { errorText, teamClient } from './teamClient'
import { notify } from '@/lib/askUser'
import { vNeed } from '@/lib/teamNeed'
import { detailText, featureText, teamTime, tt } from '@/lib/teamText'

const props = defineProps<{ data: TeamOverview; actionsTo: string }>()
const TAG: Record<TeamLogResult, string> = { ok: 'success', denied: 'warning', failed: 'danger' }
const KINDS = [...TEAM_FEATURES, 'team', 'other'] as const
const DAYS = [1, 7, 30, 90] as const
/** 一次最多导出这么多条，再多就先缩小范围 */
const EXPORT_MAX = 5000

const filter = reactive({ result: 'all', memberId: '', kind: '', shop: '', days: 7 as number })
const page = ref(1)
const logs = ref<TeamLogPage | null>(null)
const open = ref(new Set<number>())
const loading = ref(false)
const exporting = ref(false)
const error = ref('')

const statuses = computed<KmStatus[]>(() => {
  const counts = logs.value?.counts
  return [
    { key: 'all', label: tt('status.all'), count: counts?.all },
    { key: 'ok', label: tt('result.ok'), count: counts?.ok, tone: 'done' },
    { key: 'denied', label: tt('result.denied'), count: counts?.denied, tone: 'pending' },
    { key: 'failed', label: tt('result.failed'), count: counts?.failed, tone: 'error' },
  ]
})
/** 店铺选项：成员名下的店，加上记录里出现过的 */
const seenShops = ref(new Set<string>())
const shops = computed(() => [...new Set([...props.data.members.flatMap((member) => member.shops?.map((shop) => shop.name) ?? []), ...seenShops.value])].filter(Boolean).sort())
const kindText = (kind: (typeof KINDS)[number]) => (kind === 'team' || kind === 'other' ? tt(`logs.kind_${kind}`) : featureText(kind))
const query = (): TeamLogQuery => ({
  ...(filter.result === 'all' ? {} : { result: filter.result as TeamLogResult }),
  ...(filter.memberId ? { memberId: filter.memberId } : {}), ...(filter.kind ? { kind: filter.kind } : {}), ...(filter.shop ? { shop: filter.shop } : {}), days: filter.days,
})

let turn = 0
async function load() {
  const id = ++turn
  loading.value = true
  try {
    const next = await teamClient.logs({ ...query(), page: page.value })
    if (id !== turn) return
    logs.value = next
    error.value = ''
    open.value = new Set()
    for (const item of next.items) if (item.shop) seenShops.value.add(item.shop)
  } catch (reason) {
    if (id === turn) error.value = errorText(reason)
  } finally {
    if (id === turn) loading.value = false
  }
}
watch(filter, () => { if (page.value === 1) void load(); else page.value = 1 })
watch(page, () => void load())
onMounted(load)

const canOpen = (item: TeamLogEntry) => item.details.length > 0
function toggle(item: TeamLogEntry) {
  if (!canOpen(item)) return
  if (!open.value.delete(item.id)) open.value.add(item.id)
}
const from = computed(() => (logs.value ? (logs.value.page - 1) * logs.value.pageSize + 1 : 0))
const pagerText = computed(() => (logs.value ? tt('logs.range', { from: from.value, to: from.value + logs.value.items.length - 1, total: logs.value.total }) : ''))

async function exportLogs() {
  if (exporting.value) return
  exporting.value = true
  try {
    const rows: TeamLogEntry[] = []
    let total = 0
    for (let at = 1; rows.length < EXPORT_MAX; at++) {
      const next = await teamClient.logs({ ...query(), page: at })
      rows.push(...next.items)
      total = next.total
      if (!next.items.length || rows.length >= total) break
    }
    if (!rows.length) return notify(tt('logs.empty'))
    const { downloadXlsx } = await import('@/ui/views/product-research/productResearchUtils')
    const pad = (n: number) => String(n).padStart(2, '0')
    const stamp = (value: number) => { const d = new Date(value); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` }
    await downloadXlsx(`${tt('tabs.logs')}_${stamp(Date.now()).slice(0, 10)}`, [{
      name: tt('tabs.logs'),
      head: [tt('logs.time'), tt('logs.who'), tt('member.role'), tt('logs.what'), tt('logs.shop'), tt('logs.result'), tt('logs.reason'), tt('logs.details')],
      rows: rows.map((item) => [stamp(item.at), item.memberName, item.roleName, item.action, item.shop, tt(`result.${item.result}`), item.reason, item.details.map((line) => `${line.label}: ${line.value}`).join('\n')]),
    }])
    notify(tt(rows.length < total ? 'logs.exportedPart' : 'logs.exported', { count: rows.length, total }), 'success')
  } catch (reason) {
    notify(errorText(reason), 'error')
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <Teleport defer :to="actionsTo">
    <button v-need="'exportDelete'" type="button" class="vg-btn" data-testid="team-export" :disabled="exporting" @click="exportLogs"><LoaderCircle v-if="exporting" :size="15" class="vg-spin" /><Download v-else :size="15" /> {{ tt('logs.export') }}</button>
  </Teleport>

  <div class="tl">
    <KmStatusFilter v-model="filter.result" :items="statuses">
      <select v-model="filter.memberId" class="vg-select tl__sel" data-testid="team-log-member" :aria-label="tt('member.member')"><option value="">{{ tt('logs.allMembers') }}</option><option v-for="member in data.members" :key="member.id" :value="member.id">{{ member.name }}</option></select>
      <select v-model="filter.kind" class="vg-select tl__sel" data-testid="team-log-kind" :aria-label="tt('logs.what')"><option value="">{{ tt('logs.allKinds') }}</option><option v-for="kind in KINDS" :key="kind" :value="kind">{{ kindText(kind) }}</option></select>
      <select v-model="filter.shop" class="vg-select tl__sel" :aria-label="tt('logs.shop')"><option value="">{{ tt('allShops') }}</option><option v-for="shop in shops" :key="shop" :value="shop">{{ shop }}</option></select>
      <select v-model.number="filter.days" class="vg-select tl__sel tl__sel--days" :aria-label="tt('logs.time')"><option v-for="day in DAYS" :key="day" :value="day">{{ tt(day === 1 ? 'logs.today' : 'logs.days', { count: day }) }}</option></select>
    </KmStatusFilter>

    <div v-if="error" class="vg-notice vg-notice--danger"><span>{{ error }}</span><button type="button" class="vg-btn vg-btn--sm" :disabled="loading" @click="load">{{ tt('retry') }}</button></div>
    <section v-if="!logs && !error" class="vg-card"><UiSkeleton variant="list" :count="6" /></section>
    <template v-else-if="logs?.items.length">
      <div class="vg-table-wrap tl__wrap" :class="{ 'is-loading': loading }">
        <table class="vg-table vg-table--compact">
          <colgroup><col class="tl__c-time" /><col class="tl__c-who" /><col /><col class="tl__c-shop" /><col class="tl__c-result" /><col class="tl__c-open" /></colgroup>
          <thead><tr><th>{{ tt('logs.time') }}</th><th>{{ tt('logs.who') }}</th><th>{{ tt('logs.what') }}</th><th>{{ tt('logs.shop') }}</th><th>{{ tt('logs.result') }}</th><th></th></tr></thead>
          <tbody>
            <template v-for="item in logs.items" :key="item.id">
              <tr :class="{ 'is-open': open.has(item.id), 'can-open': canOpen(item) }" @click="toggle(item)">
                <td class="tl__time">{{ teamTime(item.at) }}</td>
                <td><div class="tl__who"><TeamAvatar :name="item.memberName" /><div><b>{{ item.memberName }}</b><small>{{ item.roleName }}</small></div></div></td>
                <td><div class="tl__what"><span>{{ item.action }}</span><small v-if="item.reason">{{ item.reason }}</small></div></td>
                <td>{{ item.shop || '—' }}</td>
                <td><span class="km-tag" :class="TAG[item.result]">{{ tt(`result.${item.result}`) }}</span></td>
                <td class="tl__open"><button v-if="canOpen(item)" type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-expanded="open.has(item.id)" :aria-label="tt('logs.details')" @click.stop="toggle(item)"><component :is="open.has(item.id) ? ChevronUp : ChevronDown" :size="16" /></button></td>
              </tr>
              <tr v-if="open.has(item.id)" class="tl__detail">
                <td colspan="2"></td>
                <td colspan="4"><dl><div v-for="(line, index) in item.details" :key="index"><dt>{{ line.label }}</dt><dd>{{ detailText(line.value) }}</dd></div></dl></td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <KmPager v-model:page="page" class="tl__pager" :total="logs.total" :page-size="logs.pageSize" :label="pagerText" />
    </template>
    <section v-else-if="logs" class="vg-card"><div class="vg-empty"><span class="vg-empty__icon"><History :size="22" /></span><h3>{{ tt('logs.empty') }}</h3><p>{{ tt('logs.emptyHint') }}</p></div></section>
  </div>
</template>

<style scoped>
.tl { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.tl__sel { width: 112px; }
.tl__sel--days { width: 100px; }
.tl__wrap { background: var(--km-panel); transition: opacity var(--km-fast) var(--km-ease); }
.tl__wrap.is-loading { opacity: .6; }
.tl__wrap .vg-table { min-width: 760px; table-layout: fixed; }
.tl__c-time { width: 112px; } .tl__c-who { width: 148px; } .tl__c-shop { width: 96px; } .tl__c-result { width: 120px; } .tl__c-open { width: 48px; }
.tl__time { color: var(--km-muted); font-variant-numeric: tabular-nums; }
.tl__who { display: flex; align-items: center; gap: 10px; min-width: 0; }
.tl__who > div, .tl__what { display: flex; flex-direction: column; min-width: 0; line-height: 19px; }
.tl__who b { overflow: hidden; color: var(--km-text); font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.tl__who small, .tl__what small { color: var(--km-muted); font-size: 12px; line-height: 17px; }
.tl__what { color: var(--km-text); overflow-wrap: anywhere; }
.can-open { cursor: pointer; }
.tl__open { color: var(--km-muted); text-align: center; }
.tl__open .vg-icon-btn { border-color: transparent; background: transparent; }
.vg-table--compact .is-open td { border-bottom: 0; background: var(--km-raised); }
.vg-table--compact .tl__detail td { height: 58px; background: var(--km-raised); }
.tl__detail dl { display: flex; flex-wrap: wrap; gap: 8px 36px; margin: 0; }
.tl__detail dt { color: var(--km-muted); font-size: 12px; line-height: 18px; }
.tl__detail dd { margin: 0; color: var(--km-text); line-height: 20px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.tl__pager { padding: 0; }
</style>
