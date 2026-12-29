<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
// 「选达人」：三个来源一键切换——达人广场（平台实时）｜我的达人（和本店有过往来的）｜达人库（自己存的名单、导入的）
import { computed, nextTick, onActivated, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { recallPage, usePageLoader } from '@/lib/pageCache'
import { parseRows } from './creatorHubRows'
import { ClipboardPaste, FileInput, Gift, List, Pencil, Plus, Search, Star, Trash2 } from 'lucide-vue-next'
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
import ChSourceNav from './ChSourceNav.vue'
import { creatorHubError, formatCount, type CreatorDetailTarget, type FindSource, type ProfileSaved } from './creatorHubFormat'
import './creator-find.css'

type Source = FindSource
type DetailTarget = CreatorDetailTarget

const props = defineProps<{ poolRows: CreatorHubPoolRow[]; poolTotal: number; poolLoading?: boolean; shops: CreatorHubShop[]; showShop: boolean; selectedShop: CreatorHubShop | null; searching: boolean; fetchingContacts: boolean; marks?: Record<string, OutreachMark>; shopFilter?: string; tick?: number; profileSaved?: ProfileSaved | null }>()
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
  /** 给老达人发新品 */
  repeat: []
}>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub
const SOURCE_KEY = 'creatorHub.findSource'

const readSource = (): Source => { const value = localStorage.getItem(SOURCE_KEY); return value === 'my' || value === 'library' ? value : 'market' }
const source = ref<Source>(readSource())

// ===== 用哪家店去找：上面选了店就用它；选「全部店铺」时用这里挑的，默认上次用的、登录有效的那家 =====
const FIND_SHOP_KEY = 'creatorHub.findShop'
const findShopId = ref(localStorage.getItem(FIND_SHOP_KEY) || '')
const findShop = computed(() => props.selectedShop || props.shops.find((shop) => shop.id === findShopId.value) || props.shops.find((shop) => shop.loginState !== 'expired') || props.shops[0] || null)
function useShop(id: string) {
  findShopId.value = id
  try { localStorage.setItem(FIND_SHOP_KEY, id) } catch { /* ignore */ }
}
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
const myQuery = ref('')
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

async function onImported(payload: { listId?: string; rows: CreatorHubPoolCreator[]; invite: boolean }) {
  importOpen.value = false
  void loadLists()
  emit('reloadPool')
  source.value = 'library'
  if (payload.listId) activeList.value = payload.listId
  if (payload.invite && payload.rows.length) {
    // 存好后直接去邀约：用刚导入的这批人，拉黑、标签、寄过样这些从达人库读真的
    const ids = new Set(payload.rows.map((row) => row.id))
    try {
      const rows = await parseRows<CreatorHubPoolRow>(await api.poolRowsText(payload.rows[0].shopId))
      emit('invite', rows.filter((row) => ids.has(row.id)))
    } catch (err) { emit('notify', creatorHubError(err, t), 'error') }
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
// 去别的页再回来：勾选、筛选、页码都还在，只把可能变了的数字更新一下
let entered = false
onActivated(() => {
  if (!entered) { entered = true; return }
  if (source.value !== readSource()) source.value = readSource()
  else if (source.value === 'my') void loadMy()
  else if (source.value === 'library') void loadLists()
})
// 三个来源来回切：各自停在原来看到的位置
const root = ref<HTMLElement | null>(null)
const scroller = () => { let el = root.value?.parentElement; while (el && !(el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement; return el || document.scrollingElement }
const places: Partial<Record<Source, number>> = {}
watch(source, async (value, old) => {
  places[old] = scroller()?.scrollTop || 0
  await nextTick()
  scroller()?.scrollTo({ top: places[value] || 0 })
}, { flush: 'sync' })
// 达人库整张换过（导入、搜索、同步后）：名单人数也更新
let listsTimer: ReturnType<typeof setTimeout> | undefined
watch(() => props.poolRows, () => {
  if (source.value !== 'library') return
  clearTimeout(listsTimer)
  listsTimer = setTimeout(() => void loadLists(), 300)
})
onBeforeUnmount(() => clearTimeout(listsTimer))

// 发完之后清掉勾选：三个来源各自的都清
const marketPanel = ref<InstanceType<typeof ChMarketPanel> | null>(null)
const myPanel = ref<InstanceType<typeof ChMyCreatorsPanel> | null>(null)
const libraryPanel = ref<InstanceType<typeof ChDiscoverPanel> | null>(null)
defineExpose({ clearSelection: () => { for (const panel of [marketPanel, myPanel, libraryPanel]) panel.value?.clearSelection() } })

function poolDetail(row: CreatorHubPoolRow) {
  emit('detail', { shopId: row.shopId, creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, fit: row.fit })
}
function myDetail(row: CreatorHubMyRow) {
  emit('detail', { shopId: row.shopId, creatorId: row.creatorId, handle: row.creatorHandle, nickname: row.creatorNickname, avatar: row.creatorAvatar })
}
const libExportName = computed(() => `${t('creatorHub.find.src.library')}_${activeName.value}_${new Date().toISOString().slice(0, 10)}`)
</script>

<template>
  <div ref="root" class="vg-stack" data-testid="creator-hub-find">
    <div v-if="source !== 'market' || !findShop" class="km-filterrow">
      <ChSourceNav v-model="source" />
      <span class="vg-muted cf-srcnote">{{ t(`creatorHub.find.src.${source}Desc`) }}</span>
      <div class="km-filterrow__right">
        <template v-if="source === 'my'">
          <label class="vg-search"><Search :size="15" /><input v-model="myQuery" class="vg-input" :placeholder="t('creatorHub.find.my.search')" :aria-label="t('creatorHub.find.my.search')" /></label>
          <button type="button" class="vg-btn vg-btn--outline" data-testid="creator-hub-repeat-open" @click="emit('repeat')"><Gift :size="14" />{{ t('creatorHub.find.repeatOpen') }}</button>
        </template>
        <button v-else type="button" class="vg-btn vg-btn--outline" :disabled="!findShop" :title="findShop?.name || ''" data-testid="creator-hub-import-open" @click="importOpen = true"><FileInput :size="14" />{{ t('creatorHub.find.import.open') }}</button>
      </div>
    </div>

    <KeepAlive><ChMarketPanel
      ref="marketPanel"
      v-if="source === 'market'"
      :preset="marketPreset"
      :profile-saved="profileSaved"
      :shop="findShop"
      :shops="shops"
      :marks="marks"
      @invite="(rows) => emit('invite', rows)"
      @message="(rows) => emit('message', rows)"
      @detail="poolDetail"
      @notify="(text, tone) => emit('notify', text, tone)"
      @saved="emit('reloadPool'); loadLists()"
    >
      <template #nav><ChSourceNav v-model="source" /></template>
      <template #tools>
        <select v-if="!selectedShop && shops.length > 1" class="vg-select cf-shoppick" :value="findShop?.id" :title="t('creatorHub.find.useShop')" :aria-label="t('creatorHub.find.useShop')" data-testid="creator-hub-find-shop" @change="useShop(($event.target as HTMLSelectElement).value)"><option v-for="shop in shops" :key="shop.id" :value="shop.id">{{ shop.name }}</option></select>
        <button type="button" class="vg-icon-btn" :title="t('creatorHub.find.import.open')" :aria-label="t('creatorHub.find.import.open')" data-testid="creator-hub-import-open" @click="importOpen = true"><FileInput :size="15" /></button>
      </template>
    </ChMarketPanel></KeepAlive>
    <KeepAlive><ChMyCreatorsPanel
      ref="myPanel"
      v-if="source === 'my'"
      :rows="myRows"
      :shops="shops"
      :show-shop="showShop"
      :marks="marks"
      :loading="myLoading"
      :q="myQuery"
      @detail="myDetail"
      @similar="findSimilar"
      @invite="(rows) => emit('invite', rows)"
      @message="(rows) => emit('message', rows)"
      @notify="(text, tone) => emit('notify', text, tone)"
    /></KeepAlive>
    <div v-show="source === 'library'" class="cf-lib">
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
      </aside>
      <KeepAlive><ChDiscoverPanel
        ref="libraryPanel"
        v-if="source === 'library'"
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
      /></KeepAlive>
    </div>

    <ChImportDialog :open="importOpen" :shop="findShop" :shops="shops" @close="importOpen = false" @notify="(text, tone) => emit('notify', text, tone)" @saved="onImported" />
    <ChSaveListDialog :open="toListIds.length > 0" :count="toListIds.length" @close="toListIds = []" @save="addToList" />
    <ChExportDialog :open="Boolean(exportRows)" :rows="exportRows?.selected || []" :all-rows="exportRows?.all || []" :shops="shops" :marks="marks" :source="`${t('creatorHub.find.src.library')} · ${activeName}`" :file-name="libExportName" @close="exportRows = null" @notify="(text, tone) => emit('notify', text, tone)" />
  </div>
</template>
