<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
// 「选达人」：三个来源一键切换——达人广场（平台实时）｜我的达人（和本店有过往来的）｜达人库（自己存的名单、导入的）
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { recallPage, usePageLoader } from '@/lib/pageCache'
import { parseRows } from './creatorHubRows'
import { ClipboardPaste, Database, Globe, List, Pencil, Plus, Star, Trash2, UserRoundCheck } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubPoolCreator, CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { similarQuery, type CreatorHubListSummary, type CreatorHubMarketQuery, type CreatorHubMyRow } from '../../../../../shared/creatorHubFind'
import type { OutreachMark } from '../../../../../shared/creatorOutreach'
import ChDiscoverPanel from './ChDiscoverPanel.vue'
import ChExportDialog from './ChExportDialog.vue'
import ChImportDialog from './ChImportDialog.vue'
import ChMarketPanel from './ChMarketPanel.vue'
import ChMyCreatorsPanel from './ChMyCreatorsPanel.vue'
import ChSaveListDialog from './ChSaveListDialog.vue'
import { creatorHubError, formatCount, type CreatorDetailTarget } from './creatorHubFormat'
import './creator-find.css'

type Source = 'market' | 'my' | 'library'
type DetailTarget = CreatorDetailTarget

const props = defineProps<{ poolRows: CreatorHubPoolRow[]; poolTotal: number; poolLoading?: boolean; shops: CreatorHubShop[]; showShop: boolean; selectedShop: CreatorHubShop | null; searching: boolean; fetchingContacts: boolean; marks?: Record<string, OutreachMark>; shopFilter?: string; tick?: number }>()
const emit = defineEmits<{
  invite: [rows: CreatorHubPoolRow[]]
  message: [rows: CreatorHubPoolRow[]]
  detail: [target: DetailTarget]
  notify: [text: string, tone: 'success' | 'error' | 'info']
  reloadPool: []
  /** 名单成员变了：只改这几行 */
  poolLists: [ids: string[], listId: string, member: boolean]
  source: [value: Source]
  search: [query: Record<string, unknown>]
  fetchContacts: [rows: CreatorHubPoolRow[]]
  zalo: [row: CreatorHubPoolRow]
  star: [ids: string[], starred: boolean]
  remove: [ids: string[]]
  copied: [count: number]
}>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub
const SOURCE_KEY = 'creatorHub.findSource'

const source = ref<Source>(((): Source => { const value = localStorage.getItem(SOURCE_KEY); return value === 'my' || value === 'library' ? value : 'market' })())
const marketPreset = ref<{ seq: number; from: string; query: Partial<CreatorHubMarketQuery> } | null>(null)
watch(source, (value) => {
  emit('source', value)
  try { localStorage.setItem(SOURCE_KEY, value) } catch { /* ignore */ }
  // 找相似的条件只用一次：离开达人广场再回来，恢复自己存的筛选
  if (value !== 'market') marketPreset.value = null
}, { immediate: true })

// ===== 我的达人 =====
const myRows = shallowRef<CreatorHubMyRow[]>([])
const myLoader = usePageLoader()
const myLoading = ref(false)
let myShown = ''
async function loadMy() {
  const shopId = props.shopFilter
  const key = `creator:my:${shopId || ''}`
  // 换到没看过的店：先清掉上一个店的人
  if (myShown !== key) { if (recallPage(key) === undefined) myRows.value = []; myLoading.value = true }
  try {
    await myLoader.run(key, async () => parseRows<CreatorHubMyRow>(await api.listMyCreatorsText(shopId)), (rows) => { myRows.value = rows; myShown = key; myLoading.value = false })
  } catch (err) { emit('notify', creatorHubError(err, t), 'error') } finally { if (!myLoader.loading.value) myLoading.value = false }
}

// ===== 达人库名单 =====
const lists = ref<CreatorHubListSummary[]>([])
const activeList = ref<string>('all')
const newListName = ref('')
const creating = ref(false)
const renaming = ref('')
const renameText = ref('')
const importOpen = ref(false)
const toListIds = shallowRef<string[]>([])
const exportRows = shallowRef<{ selected: CreatorHubPoolRow[]; all: CreatorHubPoolRow[] } | null>(null)

async function loadLists() {
  try {
    const shopId = props.shopFilter
    const rows = await api.listLists(shopId)
    if (shopId !== props.shopFilter) return
    lists.value = rows
    if (!['all', 'starred'].includes(activeList.value) && !lists.value.some((item) => item.id === activeList.value)) activeList.value = 'all'
  } catch (err) { emit('notify', creatorHubError(err, t), 'error') }
}
const libraryRows = computed(() => {
  if (activeList.value === 'all') return props.poolRows
  if (activeList.value === 'starred') return props.poolRows.filter((row) => row.starred)
  return props.poolRows.filter((row) => row.lists?.includes(activeList.value))
})
const starredCount = computed(() => props.poolRows.filter((row) => row.starred).length)
const activeName = computed(() => (activeList.value === 'all' ? t('creatorHub.find.lists.all') : activeList.value === 'starred' ? t('creatorHub.find.lists.starred') : lists.value.find((item) => item.id === activeList.value)?.name || ''))

async function createList() {
  const name = newListName.value.trim()
  if (!name) return
  try {
    const list = await api.createList(name)
    newListName.value = ''
    creating.value = false
    await loadLists()
    activeList.value = list.id
  } catch (err) { emit('notify', creatorHubError(err, t), 'error') }
}
async function renameList(id: string) {
  const name = renameText.value.trim()
  renaming.value = ''
  if (!name) return
  try { await api.renameList({ id, name }); await loadLists() } catch (err) { emit('notify', creatorHubError(err, t), 'error') }
}
async function removeList(item: CreatorHubListSummary) {
  if (!(await askConfirm(t('creatorHub.find.lists.removeConfirm', { name: item.name }), { danger: true }))) return
  try { await api.removeList(item.id); await loadLists(); emit('reloadPool') } catch (err) { emit('notify', creatorHubError(err, t), 'error') }
}
async function addToList(payload: { listId?: string; newListName?: string }) {
  const ids = [...toListIds.value]
  if (!ids.length) return
  try {
    let listId = payload.listId
    if (!listId && payload.newListName) listId = (await api.createList(payload.newListName)).id
    if (listId) {
      const result = await api.setListMembers({ ids, listId, member: true })
      emit('notify', t('creatorHub.find.lists.added', { count: result.changed }), 'success')
      emit('poolLists', ids, listId, true)
    }
    toListIds.value = []
    await loadLists()
  } catch (err) { emit('notify', creatorHubError(err, t), 'error') }
}
async function unlist(ids: string[]) {
  if (!ids.length || ['all', 'starred'].includes(activeList.value)) return
  const listId = activeList.value
  try {
    const result = await api.setListMembers({ ids: [...ids], listId, member: false })
    emit('notify', t('creatorHub.find.lists.removed', { count: result.changed }), 'success')
    emit('poolLists', [...ids], listId, false)
    await loadLists()
  } catch (err) { emit('notify', creatorHubError(err, t), 'error') }
}
/** 找相似：切到达人广场，带上这个达人的类目、粉丝段、受众性别 */
function findSimilar(row: CreatorHubMyRow) {
  const query = similarQuery({ followers: row.followers, categories: row.categories, topGender: row.topGender })
  if (!query.categoryIds && !query.followersMin) { emit('notify', t('creatorHub.find.similar.noData'), 'info'); return }
  marketPreset.value = { seq: (marketPreset.value?.seq || 0) + 1, from: row.creatorHandle ? `@${row.creatorHandle}` : row.creatorNickname || row.key, query }
  source.value = 'market'
}

function onImported(payload: { listId?: string; rows: CreatorHubPoolCreator[]; invite: boolean }) {
  importOpen.value = false
  void loadLists()
  emit('reloadPool')
  source.value = 'library'
  if (payload.listId) activeList.value = payload.listId
  if (payload.invite && payload.rows.length) {
    // 存好后直接去邀约：用刚导入的这批人
    const rows = payload.rows.map((row) => ({ ...row, score: 0, tier: 'C', parts: { sales: 0, content: 0, account: 0, history: 0 }, tags: [], blocked: false, ourSamples: 0, ourGmv: 0 }) as unknown as CreatorHubPoolRow)
    emit('invite', rows)
  }
}

watch(() => [source.value, props.shopFilter] as const, ([value]) => {
  if (value === 'my') void loadMy()
  if (value === 'library') void loadLists()
}, { immediate: true })
// 群发时一直有新进展：我的达人最多 5 秒更新一次；名单不受群发影响，不用重读
let tickTimer: ReturnType<typeof setTimeout> | undefined
watch(() => props.tick, () => {
  if (source.value === 'my') tickTimer ||= setTimeout(() => { tickTimer = undefined; if (source.value === 'my') void loadMy() }, 5_000)
})
onBeforeUnmount(() => clearTimeout(tickTimer))
// 达人库整张换过（导入、搜索、同步后）：名单人数也更新
let listsTimer: ReturnType<typeof setTimeout> | undefined
watch(() => props.poolRows, () => {
  if (source.value !== 'library') return
  clearTimeout(listsTimer)
  listsTimer = setTimeout(() => void loadLists(), 300)
})
onBeforeUnmount(() => clearTimeout(listsTimer))

function poolDetail(row: CreatorHubPoolRow) {
  emit('detail', { shopId: row.shopId, creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar })
}
function myDetail(row: CreatorHubMyRow) {
  emit('detail', { shopId: row.shopId, creatorId: row.creatorId, handle: row.creatorHandle, nickname: row.creatorNickname, avatar: row.creatorAvatar })
}
const libExportName = computed(() => `${t('creatorHub.find.src.library')}_${activeName.value}_${new Date().toISOString().slice(0, 10)}`)
</script>

<template>
  <div class="vg-stack" data-testid="creator-hub-find">
    <div class="cf-src" role="tablist">
      <button type="button" class="cf-src__item" :class="{ 'is-on': source === 'market' }" role="tab" :aria-selected="source === 'market'" data-testid="creator-hub-src-market" @click="source = 'market'">
        <Globe :size="20" /><span><b>{{ t('creatorHub.find.src.market') }}</b><small>{{ t('creatorHub.find.src.marketDesc') }}</small></span><span class="cf-live" style="margin-left: auto">{{ t('creatorHub.find.live2') }}</span>
      </button>
      <button type="button" class="cf-src__item" :class="{ 'is-on': source === 'my' }" role="tab" :aria-selected="source === 'my'" data-testid="creator-hub-src-my" @click="source = 'my'">
        <UserRoundCheck :size="20" /><span><b>{{ t('creatorHub.find.src.my') }}</b><small>{{ t('creatorHub.find.src.myDesc') }}</small></span><span class="cf-src__n vg-num">{{ myRows.length ? formatCount(myRows.length) : '' }}</span>
      </button>
      <button type="button" class="cf-src__item" :class="{ 'is-on': source === 'library' }" role="tab" :aria-selected="source === 'library'" data-testid="creator-hub-src-library" @click="source = 'library'">
        <Database :size="20" /><span><b>{{ t('creatorHub.find.src.library') }}</b><small>{{ t('creatorHub.find.src.libraryDesc') }}</small></span><span class="cf-src__n vg-num">{{ formatCount(poolTotal) }}</span>
      </button>
    </div>

    <ChMarketPanel
      v-if="source === 'market'"
      :preset="marketPreset"
      :shop="selectedShop"
      :shops="shops"
      :marks="marks"
      @invite="(rows) => emit('invite', rows)"
      @message="(rows) => emit('message', rows)"
      @detail="poolDetail"
      @notify="(text, tone) => emit('notify', text, tone)"
      @saved="emit('reloadPool'); loadLists()"
    />
    <ChMyCreatorsPanel
      v-else-if="source === 'my'"
      :rows="myRows"
      :shops="shops"
      :show-shop="showShop"
      :marks="marks"
      :loading="myLoading"
      @detail="myDetail"
      @similar="findSimilar"
      @invite="(rows) => emit('invite', rows)"
      @message="(rows) => emit('message', rows)"
      @notify="(text, tone) => emit('notify', text, tone)"
    />
    <div v-else class="cf-lib">
      <aside class="cf-lists" data-testid="creator-hub-lists">
        <div class="cf-lists__h">{{ t('creatorHub.find.lists.title') }}<button class="vg-link" type="button" @click="creating = !creating"><Plus :size="13" />{{ t('creatorHub.find.lists.new') }}</button></div>
        <div v-if="creating" class="cf-lists__new">
          <input v-model="newListName" class="vg-input" maxlength="40" :placeholder="t('creatorHub.find.lists.namePlaceholder')" @keydown.enter="createList" />
          <button class="vg-btn vg-btn--sm vg-btn--primary" :disabled="!newListName.trim()" @click="createList">{{ t('creatorHub.actions.save') }}</button>
        </div>
        <button type="button" class="cf-lists__it" :class="{ 'is-on': activeList === 'all' }" @click="activeList = 'all'"><List :size="15" /><span>{{ t('creatorHub.find.lists.all') }}</span><em>{{ formatCount(poolTotal) }}</em></button>
        <div class="cf-lists__g">{{ t('creatorHub.find.lists.mine') }}</div>
        <button type="button" class="cf-lists__it" :class="{ 'is-on': activeList === 'starred' }" @click="activeList = 'starred'"><Star :size="15" /><span>{{ t('creatorHub.find.lists.starred') }}</span><em>{{ formatCount(starredCount) }}</em></button>
        <template v-for="item in lists" :key="item.id">
          <div v-if="renaming === item.id" class="cf-lists__new">
            <input v-model="renameText" class="vg-input" maxlength="40" @keydown.enter="renameList(item.id)" @keydown.esc="renaming = ''" />
            <button class="vg-btn vg-btn--sm vg-btn--primary" @click="renameList(item.id)">{{ t('creatorHub.actions.save') }}</button>
          </div>
          <button v-else type="button" class="cf-lists__it" :class="{ 'is-on': activeList === item.id }" @click="activeList = item.id">
            <ClipboardPaste v-if="item.name.startsWith(t('creatorHub.find.import.listPrefix'))" :size="15" /><List v-else :size="15" />
            <span :title="item.name">{{ item.name }}</span><em>{{ formatCount(item.count) }}</em>
          </button>
        </template>
        <div v-if="!['all', 'starred'].includes(activeList)" class="cf-lists__new">
          <span class="vg-muted ch-small-inline" style="flex: 1">{{ activeName }}</span>
          <button class="vg-icon-btn" :title="t('creatorHub.find.lists.rename')" @click="renaming = activeList; renameText = activeName"><Pencil :size="13" /></button>
          <button class="vg-icon-btn vg-icon-btn--danger" :title="t('creatorHub.find.lists.remove')" @click="removeList(lists.find((item) => item.id === activeList)!)"><Trash2 :size="13" /></button>
        </div>
        <div class="cf-lists__new"><button class="vg-btn vg-btn--sm vg-btn--soft" style="flex: 1" :disabled="!selectedShop" :title="selectedShop ? '' : t('creatorHub.find.pickShopTitle')" data-testid="creator-hub-import-open" @click="importOpen = true"><ClipboardPaste :size="13" />{{ t('creatorHub.find.import.open') }}</button></div>
      </aside>
      <ChDiscoverPanel
        :rows="libraryRows"
        :loading="poolLoading"
        :shops="shops"
        :show-shop="showShop"
        :selected-shop="selectedShop"
        :searching="searching"
        :fetching-contacts="fetchingContacts"
        :marks="marks"
        :hide-search="true"
        :list-id="['all', 'starred'].includes(activeList) ? undefined : activeList"
        @search="(query) => emit('search', query)"
        @invite="(rows) => emit('invite', rows)"
        @message="(rows) => emit('message', rows)"
        @fetch-contacts="(rows) => emit('fetchContacts', rows)"
        @zalo="(row) => emit('zalo', row)"
        @star="(ids, starred) => emit('star', ids, starred)"
        @remove="(ids) => emit('remove', ids)"
        @copied="(count) => emit('copied', count)"
        @detail="poolDetail"
        @export="(selected, all) => (exportRows = { selected, all })"
        @to-list="(ids) => (toListIds = ids)"
        @unlist="unlist"
      />
    </div>

    <ChImportDialog :open="importOpen" :shop="selectedShop" :shops="shops" @close="importOpen = false" @notify="(text, tone) => emit('notify', text, tone)" @saved="onImported" />
    <ChSaveListDialog :open="toListIds.length > 0" :count="toListIds.length" @close="toListIds = []" @save="addToList" />
    <ChExportDialog :open="Boolean(exportRows)" :rows="exportRows?.selected || []" :all-rows="exportRows?.all || []" :shops="shops" :marks="marks" :source="`${t('creatorHub.find.src.library')} · ${activeName}`" :file-name="libExportName" @close="exportRows = null" @notify="(text, tone) => emit('notify', text, tone)" />
  </div>
</template>
