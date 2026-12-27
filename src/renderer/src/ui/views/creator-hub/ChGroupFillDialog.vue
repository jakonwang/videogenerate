<script setup lang="ts">
// 补满：往没满 50 人的组里加人（只往已有组里加，不建新组）。人从达人广场模板快速挑、达人库名单或我的达人里来。
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { isOwner } from '@/lib/teamAccess'
import { vNeed } from '@/lib/teamNeed'
import { AlertTriangle, BookmarkCheck, Globe, Info, ListPlus, RefreshCw, Store, UserMinus, Users, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { CREATOR_HUB_DEFAULT_EXCLUSIONS, type CreatorHubExclusions, type CreatorHubListSummary, type CreatorHubMarketQuery, type CreatorHubPickProgress } from '../../../../../shared/creatorHubFind'
import { INVITE_GROUP_MAX, type OutreachCreator, type OutreachFillPlan, type OutreachPlatformGroup, type OutreachSkip, type OutreachTaskRow } from '../../../../../shared/creatorOutreach'
import { creatorHubError, formatCount } from './creatorHubFormat'

const props = defineProps<{ open: boolean; shop: CreatorHubShop | null; picked: OutreachPlatformGroup[] }>()
const emit = defineEmits<{ close: []; started: [task: OutreachTaskRow] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

type Source = 'market' | 'list' | 'mine'
type Template = { name: string; form: Record<string, unknown> }
const source = ref<Source>('market')
const templates = ref<Template[]>([])
const templateName = ref('')
const lists = ref<CreatorHubListSummary[]>([])
const listId = ref('')
const creators = ref<OutreachCreator[]>([])
const fill = ref<OutreachFillPlan | null>(null)
const progress = ref<CreatorHubPickProgress | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const needsVerify = ref(false)
let timer: ReturnType<typeof setInterval> | null = null
let seq = 0
let loadSeq = 0

function readJson<T>(key: string, fallback: T): T {
  try { const value = JSON.parse(localStorage.getItem(key) || 'null'); return value && typeof value === 'object' ? value as T : fallback } catch { return fallback }
}
/** 选中的组（没选就是全部没满的组）还能放几个人 */
const pickedRoom = computed(() => props.picked.filter((row) => row.status === 'ongoing').reduce((sum, row) => sum + Math.max(0, INVITE_GROUP_MAX - row.creators), 0))
const room = computed(() => fill.value?.room ?? pickedRoom.value)
const picking = computed(() => progress.value?.status === 'running')
const skipEntries = computed(() => Object.entries(fill.value?.skipped || {}).filter(([, count]) => count) as Array<[OutreachSkip, number]>)

/** 达人广场的表单 → 查询（和达人广场页一样去掉空值） */
function toQuery(form: Record<string, unknown>, shopId: string): CreatorHubMarketQuery {
  const query: Record<string, unknown> = { shopId, sort: form.sort || 'gmv' }
  for (const [key, value] of Object.entries(form)) {
    if (key === 'sort' || value == null || value === '' || value === false) continue
    if (Array.isArray(value) && !value.length) continue
    if (typeof value === 'number' && !(value > 0)) continue
    query[key] = typeof value === 'string' ? value.trim() : value
  }
  // 模板里的数组是响应式的，先转成普通数据才能传给主进程
  return JSON.parse(JSON.stringify(query)) as CreatorHubMarketQuery
}

/** 发给主进程前去掉响应式代理（不然 IPC 报 could not be cloned） */
const plainCreators = () => creators.value.map((item) => ({ ...item }))
async function refreshPlan() {
  if (!props.shop) return
  const id = ++seq
  try {
    const value = await api.fillPlan({ shopId: props.shop.id, groupIds: props.picked.map((row) => row.id), creators: plainCreators() })
    if (id === seq) fill.value = value
  } catch (err) { if (id === seq) error.value = creatorHubError(err, t) }
}

async function loadSource() {
  const shop = props.shop
  if (!shop) return
  // 来回切来源时，先点的那次后回来，不能盖住现在选的人
  const mine = ++loadSeq
  error.value = ''
  loading.value = true
  try {
    if (source.value === 'list') {
      if (!lists.value.length) lists.value = (await api.listLists(shop.id)).filter((item) => item.count > 0)
      if (!listId.value && lists.value[0]) listId.value = lists.value[0].id
      const wanted = listId.value
      const pool = wanted ? await api.poolRows(shop.id) : []
      if (mine !== loadSeq) return
      creators.value = pool.filter((row) => row.lists?.includes(listId.value)).map((row) => ({ creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, invitedIn90d: row.invitedIn90d, collaborated: row.collaborated, blocked: row.blocked || row.blockedByShop }))
    } else if (source.value === 'mine') {
      // 我的达人本来就合作过：是有意再邀，不按「合作过」跳过
      const people = await api.listMyCreators(shop.id)
      if (mine !== loadSeq) return
      creators.value = people.filter((row) => row.shopId === shop.id).map((row) => ({ creatorId: row.creatorId, handle: row.creatorHandle, nickname: row.creatorNickname, avatar: row.creatorAvatar }))
    } else {
      creators.value = []
    }
    await refreshPlan()
  } catch (err) { if (mine === loadSeq) error.value = creatorHubError(err, t) } finally { if (mine === loadSeq) loading.value = false }
}

watch(() => props.open, async (open) => {
  if (!open || !props.shop) return
  error.value = ''
  needsVerify.value = false
  fill.value = null
  creators.value = []
  lists.value = []
  listId.value = ''
  templates.value = readJson<Template[]>('creatorHub.marketTemplates', []).filter((item) => item && item.name && item.form)
  templateName.value = templates.value[0]?.name || ''
  source.value = 'market'
  const value = await api.marketPickProgress(props.shop.id).catch(() => null)
  progress.value = value?.status === 'running' ? value : null
  if (progress.value) startPolling()
  await refreshPlan()
})
watch(source, () => { if (props.open) void loadSource() })
watch(listId, () => { if (props.open && source.value === 'list') void loadSource() })

/* ---------- 达人广场：按模板在后台挑「还能放几个人」那么多 */
async function pickFromMarket() {
  const shop = props.shop
  if (!shop || picking.value || !room.value) return
  error.value = ''
  needsVerify.value = false
  const template = templates.value.find((item) => item.name === templateName.value)
  const form = template?.form || readJson<Record<string, unknown>>('creatorHub.marketForm', {})
  const rules = { ...CREATOR_HUB_DEFAULT_EXCLUSIONS, ...readJson<Partial<CreatorHubExclusions>>('creatorHub.marketRules', {}) }
  try {
    progress.value = await api.marketPickStart({ query: toQuery(form, shop.id), rules, count: Math.min(5000, Math.ceil(room.value * 1.2)) })
    startPolling()
  } catch (err) { error.value = creatorHubError(err, t) }
}
async function poll() {
  const shop = props.shop
  if (!shop) return
  try {
    const value = await api.marketPickProgress(shop.id)
    progress.value = value
    if (value && value.status !== 'running') {
      stopPolling()
      if (value.status === 'failed' && value.error) {
        error.value = creatorHubError(value.error, t)
        needsVerify.value = value.error.includes('MARKET_VERIFY')
      }
      const rows = await api.marketPickResult(shop.id)
      creators.value = rows.map((row) => ({ creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, invitedIn90d: row.invitedIn90d, collaborated: row.collaborated, blocked: row.blocked || row.blockedByShop }))
      await refreshPlan()
    }
  } catch (err) { error.value = creatorHubError(err, t); stopPolling() }
}
function startPolling() {
  stopPolling()
  timer = setInterval(() => { void poll() }, 1000)
}
function stopPolling() {
  if (timer) clearInterval(timer)
  timer = null
}
onBeforeUnmount(stopPolling)
async function openVerify() {
  if (!props.shop) return
  try { await api.openBackend({ id: props.shop.id, path: 'affiliate/creator' }) } catch (err) { error.value = creatorHubError(err, t) }
}

async function start() {
  const shop = props.shop
  if (!shop || busy.value || !fill.value?.ready) return
  busy.value = true
  error.value = ''
  try {
    const task = await api.fillStart({ shopId: shop.id, groupIds: props.picked.map((row) => row.id), creators: plainCreators(), name: t('creatorHub.outreach.groups.taskName.fill', { count: fill.value.groups.length }) })
    emit('started', task)
  } catch (err) { error.value = creatorHubError(err, t) } finally { busy.value = false }
}

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value, content: () => (source.value === 'market' ? creators.value.map((item) => item.creatorId) : []) })
</script>

<template>
  <Teleport to="body">
    <div v-if="open && shop" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog co-dlg co-dlg--narrow cg-dlg" role="dialog" aria-modal="true" data-testid="creator-outreach-fill-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><ListPlus :size="19" /></span>
            <div><h2>{{ t('creatorHub.outreach.groups.fillTitle') }}</h2><span class="co-who"><Store :size="13" />{{ shop.name }} · {{ t('creatorHub.outreach.groups.fillWho', { groups: formatCount(fill?.groups.length ?? picked.length), room: formatCount(room) }) }}</span></div>
          </div>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <div class="co-label"><b>{{ t('creatorHub.outreach.groups.fillFrom') }}</b></div>
          <div class="cg-opts">
            <button type="button" class="cg-opt" :class="{ 'is-on': source === 'market' }" @click="source = 'market'">
              <span class="cg-opt__rd" />
              <span><b><Globe :size="13" />{{ t('creatorHub.outreach.groups.srcMarket') }}</b><small>{{ t('creatorHub.outreach.groups.srcMarketHint', { n: formatCount(room) }) }}</small></span>
            </button>
            <div v-if="source === 'market'" class="cg-sub">
              <select v-if="templates.length" v-model="templateName" class="vg-select vg-select--sm" :aria-label="t('creatorHub.find.tpl')">
                <option v-for="item in templates" :key="item.name" :value="item.name">{{ t('creatorHub.find.tpl') }}「{{ item.name }}」</option>
              </select>
              <span v-else class="vg-muted">{{ t('creatorHub.outreach.groups.noTemplate') }}</span>
              <button class="vg-btn vg-btn--sm vg-btn--soft" :disabled="picking || !room" @click="pickFromMarket"><RefreshCw v-if="picking" :size="13" class="vg-spin" /><Users v-else :size="13" />{{ picking ? t('creatorHub.find.pick.reading', { pages: progress?.pages || 0 }) : t('creatorHub.outreach.groups.pickNow') }}</button>
              <span v-if="progress" class="vg-muted">{{ t('creatorHub.find.pick.progress', { picked: formatCount(progress.picked), excluded: formatCount(progress.excluded) }) }}</span>
            </div>
            <button type="button" class="cg-opt" :class="{ 'is-on': source === 'list' }" @click="source = 'list'">
              <span class="cg-opt__rd" />
              <span><b><BookmarkCheck :size="13" />{{ t('creatorHub.outreach.groups.srcList') }}</b><small>{{ t('creatorHub.outreach.groups.srcListHint') }}</small></span>
            </button>
            <div v-if="source === 'list'" class="cg-sub">
              <select v-if="lists.length" v-model="listId" class="vg-select vg-select--sm" :aria-label="t('creatorHub.outreach.groups.srcList')">
                <option v-for="item in lists" :key="item.id" :value="item.id">{{ item.name }} · {{ formatCount(item.count) }}</option>
              </select>
              <span v-else-if="!loading" class="vg-muted">{{ t('creatorHub.outreach.groups.noList') }}</span>
            </div>
            <button type="button" class="cg-opt" :class="{ 'is-on': source === 'mine' }" @click="source = 'mine'">
              <span class="cg-opt__rd" />
              <span><b><Users :size="13" />{{ t('creatorHub.outreach.groups.srcMine') }}</b><small>{{ t('creatorHub.outreach.groups.srcMineHint') }}</small></span>
            </button>
          </div>

          <div class="co-sum">
            <div><small><Users :size="13" />{{ t('creatorHub.outreach.groups.fillHave') }}</small><b class="vg-num"><RefreshCw v-if="loading" :size="14" class="vg-spin" /><template v-else>{{ formatCount(creators.length) }}</template></b></div>
            <div class="is-ok"><small><ListPlus :size="13" />{{ t('creatorHub.outreach.groups.fillReady') }}</small><b class="vg-num">{{ formatCount(fill?.ready || 0) }}</b></div>
            <div class="is-warn"><small><UserMinus :size="13" />{{ t('creatorHub.outreach.invite.statSkipped') }}</small><b class="vg-num">{{ formatCount(skipEntries.reduce((sum, [, n]) => sum + n, 0)) }}</b></div>
            <div><small>{{ t('creatorHub.outreach.groups.fillRoom') }}</small><b class="vg-num">{{ formatCount(room) }}</b></div>
          </div>
          <div v-if="skipEntries.length" class="co-skips">
            <div v-for="[reason, count] in skipEntries" :key="reason"><UserMinus :size="14" class="vg-muted" />{{ t(`creatorHub.outreach.skip.${reason}`) }}<span>{{ count }}</span></div>
          </div>
          <div class="co-pace"><Info :size="15" /><span>{{ t('creatorHub.outreach.groups.fillNote') }}</span></div>
          <div v-if="fill && !fill.groups.length" class="vg-notice vg-notice--warning"><Info :size="16" /><span>{{ t('creatorHub.outreach.errors.OUTREACH_GROUP_NONE') }}</span></div>
          <div v-if="error" class="vg-notice vg-notice--danger cf-alert" role="alert"><AlertTriangle :size="16" /><span>{{ error }}</span><em><button v-if="needsVerify && isOwner()" class="vg-btn vg-btn--sm vg-btn--primary" @click="openVerify">{{ t('creatorHub.find.verify') }}</button></em></div>
        </div>
        <div class="vg-dialog__foot">
          <span class="co-tip"><Info :size="13" />{{ t('creatorHub.outreach.invite.background') }}</span>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn vg-btn--outline" :disabled="busy" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
            <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--primary" :disabled="busy || picking || !fill?.ready" data-testid="creator-outreach-fill-start" @click="start"><RefreshCw v-if="busy" :size="14" class="vg-spin" /><ListPlus v-else :size="14" />{{ t('creatorHub.outreach.groups.fillStart', { n: formatCount(fill?.ready || 0) }) }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
