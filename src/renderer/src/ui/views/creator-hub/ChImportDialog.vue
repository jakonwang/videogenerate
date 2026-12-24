<script setup lang="ts">
// 导入指定达人：粘贴账号 / 主页链接 / 达人 ID，或拖进 Excel / CSV；在平台上逐个核对，再存进名单或直接去邀约。只读，不发任何东西。
import PageQueue from '../../components/PageQueue.vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { AlertCircle, AlertTriangle, ClipboardPaste, RefreshCw, Send, Store, Swords, Upload, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubPoolCreator, CreatorHubShop } from '../../../../../shared/creatorHub'
import { parseCreatorTokens, type CreatorHubCompetitorShop, type CreatorHubImportProgress, type CreatorHubListSummary } from '../../../../../shared/creatorHubFind'
import { brokenAvatars } from './brokenAvatars'
import { initialOf, creatorHubError, formatCount, formatMoneyShort, shopMoney } from './creatorHubFormat'

const props = defineProps<{ open: boolean; shop: CreatorHubShop | null; shops: CreatorHubShop[] }>()
const emit = defineEmits<{ close: []; notify: [text: string, tone: 'success' | 'error' | 'info']; saved: [payload: { listId?: string; rows: CreatorHubPoolCreator[]; invite: boolean }] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const text = ref('')
const over = ref(false)
const progress = ref<CreatorHubImportProgress | null>(null)
const error = ref('')
const lists = ref<CreatorHubListSummary[]>([])
const listPick = ref('__new')
const listName = ref('')
const saving = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
let timer: ReturnType<typeof setInterval> | null = null
/** 输入框里的示例（只是示例数据，不用翻译） */
const EXAMPLE = '@ngoctram.rv\nhttps://www.tiktok.com/@thao.phukien\n@minhchau.daily, @linhbongtai\n7494012993756366668'

/** 一次最多核对 300 个，多出来的存完后留在输入框里接着核对 */
const rest = ref<string[]>([])
const checking = ref(false)
const parsed = computed(() => parseCreatorTokens(text.value))

/** 竞品达人：竞店分析（FastMoss）里给对手带货的人，点一下把账号填进来，名单名也改成「竞品·店名」 */
const competitors = ref<CreatorHubCompetitorShop[]>([])
function useCompetitor(shop: CreatorHubCompetitorShop) {
  const have = new Set(parsed.value.tokens.map((item) => item.value.toLowerCase()))
  const add = shop.creators.map((item) => item.handle).filter((handle) => !have.has(handle))
  text.value = [text.value.trim(), ...add.map((handle) => `@${handle}`)].filter(Boolean).join('\n')
  listPick.value = '__new'
  listName.value = t('creatorHub.find.import.competitorList', { name: shop.name }).slice(0, 40)
}
const running = computed(() => progress.value?.status === 'running')
const done = computed(() => progress.value && progress.value.status !== 'running')
const currency = computed(() => shopMoney(props.shops, props.shop?.id))

function defaultName() {
  const date = new Date()
  return t('creatorHub.find.import.listName', { date: `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` })
}
watch(() => props.open, async (open) => {
  if (!open) { stopPolling(); return }
  error.value = ''
  lists.value = await api.listLists().catch(() => [])
  competitors.value = await api.competitorCreators().catch(() => [])
  listName.value = defaultName()
  listPick.value = '__new'
  if (props.shop) {
    const value = await api.importProgress(props.shop.id).catch(() => null)
    progress.value = value
    if (value?.status === 'running') startPolling()
  }
})

async function readFile(file: File) {
  error.value = ''
  try {
    const data = new Uint8Array(await file.arrayBuffer())
    const result = await api.importFileText({ name: file.name, data })
    text.value = [text.value.trim(), result.text.trim()].filter(Boolean).join('\n')
  } catch (err) { error.value = creatorHubError(err, t) }
}
function onDrop(event: DragEvent) {
  over.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) void readFile(file)
}
function onPick(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (file) void readFile(file)
  ;(event.target as HTMLInputElement).value = ''
}

async function poll() {
  if (!props.shop) return
  try {
    progress.value = await api.importProgress(props.shop.id)
    if (progress.value?.status !== 'running') stopPolling()
    if (progress.value?.status === 'failed' && progress.value.error) error.value = creatorHubError(progress.value.error, t)
  } catch (err) { error.value = creatorHubError(err, t); stopPolling() }
}
function startPolling() { stopPolling(); timer = setInterval(() => { void poll() }, 1000) }
function stopPolling() { if (timer) clearInterval(timer); timer = null }
onBeforeUnmount(stopPolling)

async function check() {
  if (!props.shop || !parsed.value.tokens.length || checking.value) return
  error.value = ''
  checking.value = true
  rest.value = parsed.value.tokens.slice(300).map((item) => item.raw)
  try {
    progress.value = await api.importStart({ shopId: props.shop.id, text: text.value })
    startPolling()
  } catch (err) { error.value = creatorHubError(err, t) } finally { checking.value = false }
}
async function stop() { if (props.shop) await api.importStop(props.shop.id).catch(() => undefined) }
function again() { progress.value = null; error.value = '' }

async function save(invite: boolean) {
  const shop = props.shop
  const value = progress.value
  if (!shop || !value?.found.length || saving.value) return
  saving.value = true
  try {
    const rows = value.found
    const result = await api.saveToLibrary({
      shopId: shop.id,
      ids: rows.map((row) => row.id),
      source: 'import',
      ...(listPick.value === '__new' ? { newListName: listName.value.trim() || defaultName() } : listPick.value ? { listId: listPick.value } : {}),
    })
    emit('notify', t('creatorHub.find.savedToLibrary', { added: result.added, updated: result.updated }), 'success')
    emit('saved', { listId: result.listId, rows, invite })
    progress.value = null
    text.value = rest.value.join('\n')
    if (rest.value.length) emit('notify', t('creatorHub.find.import.restLeft', { n: rest.value.length }), 'info')
    rest.value = []
  } catch (err) { emit('notify', creatorHubError(err, t), 'error') } finally { saving.value = false }
}
function gmvText(row: CreatorHubPoolCreator) {
  return row.gmv != null ? formatMoneyShort(row.gmv, currency.value) : row.gmvRange || '—'
}

// 粘贴的名单关了也留着，不用问
const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => running.value || saving.value })
</script>

<template>
  <Teleport to="body">
    <div v-if="open && shop" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog cf-dlg cf-dlg--wide ch-page" role="dialog" aria-modal="true" data-testid="creator-hub-import-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><ClipboardPaste :size="19" /></span>
            <div><h2>{{ t('creatorHub.find.import.title') }}</h2><span class="co-who"><Store :size="13" />{{ shop.name }}</span></div>
          </div>
          <button class="vg-icon-btn" :disabled="saving" :aria-label="t('creatorHub.actions.close')" @click="emit('close')"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <template v-if="!progress">
            <div class="co-label"><b>{{ t('creatorHub.find.import.paste') }}</b>{{ t('creatorHub.find.import.pasteHint') }}</div>
            <div v-if="competitors.length" class="cf-comp" data-testid="creator-hub-import-competitors">
              <span class="cf-comp__label"><Swords :size="13" />{{ t('creatorHub.find.import.competitor') }}</span>
              <button v-for="item in competitors" :key="item.sellerId" type="button" class="cf-chip" :title="t('creatorHub.find.import.competitorTip', { count: item.creators.length })" @click="useCompetitor(item)">{{ item.name }} <em>{{ item.creators.length }}</em></button>
            </div>
            <textarea v-model="text" autofocus class="vg-input cf-ta" :placeholder="EXAMPLE" data-testid="creator-hub-import-text" />
            <button type="button" class="cf-drop" :class="{ 'is-over': over }" @click="fileInput?.click()" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="onDrop">
              <Upload :size="22" /><span><b>{{ t('creatorHub.find.import.drop') }}</b>{{ t('creatorHub.find.import.dropHint') }}</span>
            </button>
            <input ref="fileInput" type="file" accept=".xlsx,.xls,.csv" hidden @change="onPick" />
            <div v-if="text.trim()" class="co-tip">
              {{ t('creatorHub.find.import.recognized', { count: parsed.tokens.length, dup: parsed.duplicates }) }}
              <template v-if="parsed.invalid.length"> · {{ t('creatorHub.find.import.invalid', { count: parsed.invalid.length, sample: parsed.invalid.slice(0, 3).join('、') }) }}</template>
              <template v-if="parsed.tokens.length > 300"> · {{ t('creatorHub.find.import.max300') }}</template>
            </div>
          </template>
          <template v-else>
            <div class="cf-sum">
              <div><small>{{ t('creatorHub.find.import.sum.total') }}</small><b class="vg-num">{{ progress.total }}</b></div>
              <div><small>{{ t('creatorHub.find.import.sum.found') }}</small><b class="vg-num cf-good">{{ progress.found.length }}</b></div>
              <div><small>{{ t('creatorHub.find.import.sum.dup') }}</small><b class="vg-num">{{ progress.duplicates }}</b></div>
              <div><small>{{ t('creatorHub.find.import.sum.missed') }}</small><b class="vg-num" :style="{ color: progress.missed.length ? 'var(--vg-amber)' : '' }">{{ progress.missed.length }}</b></div>
            </div>
            <div v-if="progress.invalid.length" class="co-tip"><AlertCircle :size="13" />{{ t('creatorHub.find.import.invalid', { count: progress.invalid.length, sample: progress.invalid.slice(0, 3).join('、') }) }}</div>
            <div v-if="running" class="cf-progress">
              <div class="cf-progress__row"><b><PageQueue name="market-import" :cancel="false">{{ t('creatorHub.find.import.checking', { checked: progress.checked, total: progress.total }) }}</PageQueue></b></div>
              <div class="cf-progress__bar"><u :style="{ width: `${Math.round((progress.checked / Math.max(1, progress.total)) * 100)}%` }" /></div>
            </div>
            <div class="cf-mini">
              <table class="vg-table vg-table--compact">
                <thead><tr><th>{{ t('creatorHub.samples.colCreator') }}</th><th class="num">{{ t('creatorHub.find.followers') }}</th><th class="num">{{ t('creatorHub.find.gmv30') }}</th><th>{{ t('creatorHub.find.import.state') }}</th></tr></thead>
                <tbody>
                  <tr v-for="row in progress.found" :key="row.id">
                    <td><span class="ch-person">
                      <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.avatar)" />
                      <span v-else class="vg-avatar">{{ initialOf(row.nickname || row.handle) }}</span>
                      <span class="vg-list__main"><span class="vg-list__title">{{ row.nickname || row.handle }}</span><span class="vg-list__sub">@{{ row.handle }}</span></span>
                    </span></td>
                    <td class="num">{{ formatCount(row.followers) }}</td>
                    <td class="num">{{ gmvText(row) }}</td>
                    <td><span class="vg-pill" :class="row.collaborated || row.invitedIn90d ? 'vg-pill--blue' : 'vg-pill--green'">{{ row.collaborated ? t('creatorHub.find.import.foundCollab') : row.invitedIn90d ? t('creatorHub.find.import.foundInvited') : t('creatorHub.find.import.found') }}</span></td>
                  </tr>
                  <tr v-for="miss in progress.missed" :key="miss.raw">
                    <td><span class="ch-person"><span class="vg-avatar">?</span><b>{{ miss.raw }}</b></span></td>
                    <td class="num vg-muted">—</td><td class="num vg-muted">—</td>
                    <td><span class="vg-pill vg-pill--amber">{{ t(`creatorHub.find.import.miss.${miss.reason}`) }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="done && progress.found.length" class="cf-row">
              <span>{{ t('creatorHub.find.lists.into') }}</span>
              <select v-model="listPick" class="vg-select" style="width: 220px">
                <option value="__new">{{ t('creatorHub.find.lists.newOption') }}</option>
                <option value="">{{ t('creatorHub.find.lists.noList') }}</option>
                <option v-for="item in lists" :key="item.id" :value="item.id">{{ item.name }}（{{ item.count }}）</option>
              </select>
              <input v-if="listPick === '__new'" v-model="listName" class="vg-input" style="width: 200px" maxlength="40" />
            </div>
          </template>
          <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><AlertTriangle :size="16" /><span>{{ error }}</span></div>
        </div>
        <div class="vg-dialog__foot">
          <span class="co-tip"><AlertCircle :size="13" />{{ t('creatorHub.find.import.safe') }}</span>
          <div class="vg-dialog__foot-actions">
            <template v-if="!progress">
              <button class="vg-btn" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
              <button class="vg-btn vg-btn--primary" :disabled="!parsed.tokens.length || checking" data-testid="creator-hub-import-check" @click="check"><RefreshCw :size="14" />{{ t('creatorHub.find.import.check', { count: Math.min(300, parsed.tokens.length) }) }}</button>
            </template>
            <button v-else-if="running" class="vg-btn" @click="stop">{{ t('creatorHub.find.pick.stop') }}</button>
            <template v-else>
              <button class="vg-btn vg-btn--ghost" @click="again">{{ t('creatorHub.find.import.again') }}</button>
              <button class="vg-btn" :disabled="!progress.found.length || saving" data-testid="creator-hub-import-save" @click="save(false)">{{ t('creatorHub.find.import.saveOnly') }}</button>
              <button class="vg-btn vg-btn--primary" :disabled="!progress.found.length || saving" @click="save(true)"><Send :size="14" />{{ t('creatorHub.find.import.saveInvite') }}</button>
            </template>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
