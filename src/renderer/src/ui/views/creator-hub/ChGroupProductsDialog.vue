<script setup lang="ts">
// 改商品：给选中的组加商品 / 去掉商品 / 改佣金。每个组读一遍再改，改完再读一遍核对。
import { computed, ref, watch } from 'vue'
import { vNeed } from '@/lib/teamNeed'
import { Check, Info, Package, Percent, Plus, RefreshCw, Search, Store, Trash2, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { DEFAULT_ADS_COMMISSION, GROUP_PRODUCT_MAX, type OutreachGroupOpOptions, type OutreachPlatformGroup, type OutreachProduct, type OutreachProductOption, type OutreachTaskRow } from '../../../../../shared/creatorOutreach'
import { creatorHubError, formatCount, formatMoney, shopMoney } from './creatorHubFormat'

const props = defineProps<{ open: boolean; shop: CreatorHubShop | null; picked: OutreachPlatformGroup[]; thumbs: Record<string, string> }>()
const emit = defineEmits<{ close: []; started: [task: OutreachTaskRow] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

type Mode = 'add' | 'remove' | 'commission'
const mode = ref<Mode>('add')
const adding = ref<OutreachProduct[]>([])
const removing = ref<Set<string>>(new Set())
const commissions = ref<Record<string, number>>({})
const options = ref<OutreachProductOption[]>([])
const titles = ref<Record<string, Pick<OutreachProductOption, 'title' | 'thumb'>>>({})
const query = ref('')
const loading = ref(false)
/** 店长里预设的广告佣金，新加的商品先带上 */
const presetAds = ref(DEFAULT_ADS_COMMISSION)
const busy = ref(false)
const error = ref('')
let searchTimer: ReturnType<typeof setTimeout> | null = null

/** 选中的组里现在有的商品：商品号 → 在几个组里、最低佣金、最低广告佣金 */
const current = computed(() => {
  const map = new Map<string, { productId: string; groups: number; commission?: number; adsCommission?: number }>()
  for (const group of props.picked) {
    for (const product of group.products) {
      const item = map.get(product.productId) || { productId: product.productId, groups: 0, commission: product.commission, adsCommission: product.adsCommission }
      item.groups += 1
      if (product.commission != null) item.commission = item.commission == null ? product.commission : Math.min(item.commission, product.commission)
      if (product.adsCommission != null) item.adsCommission = item.adsCommission == null ? product.adsCommission : Math.min(item.adsCommission, product.adsCommission)
      map.set(product.productId, item)
    }
  }
  return [...map.values()].sort((a, b) => b.groups - a.groups)
})
const pickedIds = computed(() => new Set(adding.value.map((item) => item.productId)))
const badCommission = (value: number | undefined) => !(Number(value) >= 1 && Number(value) <= 80)
const changes = computed(() => {
  const options: OutreachGroupOpOptions = {}
  if (adding.value.length) options.addProducts = adding.value
  if (removing.value.size) options.removeProductIds = [...removing.value]
  const map = Object.fromEntries(Object.entries(commissions.value).filter(([id, value]) => {
    const before = current.value.find((item) => item.productId === id)?.commission
    return Number.isFinite(value) && value !== before
  }))
  if (Object.keys(map).length) options.commissions = map
  return options
})
const changeCount = computed(() => (changes.value.addProducts?.length || 0) + (changes.value.removeProductIds?.length || 0) + Object.keys(changes.value.commissions || {}).length)
const invalid = computed(() => adding.value.some((item) => badCommission(item.commission) || badCommission(item.adsCommission)) || Object.values(changes.value.commissions || {}).some((value) => badCommission(value)) || (removing.value.size > 0 && removing.value.size >= current.value.length && !adding.value.length))

let seq = 0
async function loadOptions() {
  if (!props.shop) return
  const mine = ++seq
  loading.value = true
  try {
    const result = await api.outreachProducts({ shopId: props.shop.id, q: query.value.trim() || undefined })
    if (mine !== seq) return
    options.value = result.rows
    presetAds.value = result.adsCommission ?? DEFAULT_ADS_COMMISSION
    const map = { ...titles.value }
    for (const item of [...result.rows, ...result.last]) map[item.productId] = item
    titles.value = map
  } catch (err) { if (mine === seq) error.value = creatorHubError(err, t) } finally { if (mine === seq) loading.value = false }
}
watch(() => props.open, (open) => {
  if (!open) return
  mode.value = 'add'
  adding.value = []
  removing.value = new Set()
  commissions.value = {}
  query.value = ''
  error.value = ''
  void loadOptions()
})
watch(query, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void loadOptions(), 300)
})

function add(option: OutreachProductOption) {
  if (pickedIds.value.has(option.productId) || adding.value.length >= GROUP_PRODUCT_MAX) return
  const commission = adding.value[adding.value.length - 1]?.commission ?? current.value[0]?.commission ?? 10
  adding.value = [...adding.value, { productId: option.productId, title: option.title, thumb: option.thumb, price: option.price, currency: option.currency, commission, adsCommission: presetAds.value }]
}
function setAddCommission(id: string, key: 'commission' | 'adsCommission', value: string) {
  adding.value = adding.value.map((item) => (item.productId === id ? { ...item, [key]: Number(value) } : item))
}
function toggleRemove(id: string) {
  const next = new Set(removing.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  removing.value = next
}
function setCommission(id: string, value: string) {
  commissions.value = { ...commissions.value, [id]: Number(value) }
}
const title = (id: string) => titles.value[id]?.title || `ID ${id}`
const thumb = (id: string) => props.thumbs[id] || titles.value[id]?.thumb || ''
const priceText = (option: { price?: number; currency?: string }) => (option.price != null ? formatMoney(option.price, option.currency || shopMoney(props.shop ? [props.shop] : [], props.shop?.id)) : '')

async function start() {
  if (!props.shop || busy.value || !changeCount.value || invalid.value) return
  busy.value = true
  error.value = ''
  try {
    const task = await api.groupsStart({ shopId: props.shop.id, op: 'products', scope: { groupIds: props.picked.map((row) => row.id) }, options: JSON.parse(JSON.stringify(changes.value)), name: t('creatorHub.outreach.groups.taskName.products', { count: props.picked.length }) })
    emit('started', task)
  } catch (err) { error.value = creatorHubError(err, t) } finally { busy.value = false }
}

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value, content: () => changes.value })
</script>

<template>
  <Teleport to="body">
    <div v-if="open && shop" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog co-dlg co-dlg--narrow cg-dlg" role="dialog" aria-modal="true" data-testid="creator-outreach-products-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Package :size="19" /></span>
            <div><h2>{{ t('creatorHub.outreach.groups.productsTitle') }}</h2><span class="co-who"><Store :size="13" />{{ shop.name }} · {{ t('creatorHub.outreach.groups.picked', { n: picked.length }) }}</span></div>
          </div>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <div class="vg-seg vg-seg--sm" style="align-self: flex-start">
            <button v-for="key in (['add', 'remove', 'commission'] as const)" :key="key" type="button" class="vg-seg__btn" :class="{ 'is-active': mode === key }" @click="mode = key">{{ t(`creatorHub.outreach.groups.pmode.${key}`) }}</button>
          </div>

          <template v-if="mode === 'add'">
            <table v-if="adding.length" class="vg-table vg-table--compact co-ptable co-ptable--pct">
              <thead>
                <tr>
                  <th>{{ t('creatorHub.outreach.invite.products') }}</th>
                  <th class="num co-ptable__pct">{{ t('creatorHub.outreach.invite.commission') }}</th>
                  <th class="num co-ptable__pct">{{ t('creatorHub.outreach.invite.adsCommission') }}</th>
                  <th class="co-ptable__act" />
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in adding" :key="item.productId">
                  <td><div class="vg-row"><img v-if="item.thumb" class="co-thumb" :src="item.thumb" alt="" referrerpolicy="no-referrer" /><span v-else class="co-thumb" /><span class="vg-list__main co-title"><span class="vg-list__title vg-ellipsis">{{ item.title || item.productId }}</span><span class="vg-list__sub">ID {{ item.productId }}</span></span></div></td>
                  <td class="num"><label class="co-commission" :class="{ 'vg-input--error': badCommission(item.commission) }"><input type="number" min="1" max="80" step="0.5" :value="item.commission" :aria-label="t('creatorHub.outreach.invite.commission')" @input="setAddCommission(item.productId, 'commission', ($event.target as HTMLInputElement).value)" /><span>%</span></label></td>
                  <td class="num"><label class="co-commission" :class="{ 'vg-input--error': badCommission(item.adsCommission) }"><input type="number" min="1" max="80" step="0.5" :value="item.adsCommission" :aria-label="t('creatorHub.outreach.invite.adsCommission')" data-testid="creator-group-ads-commission" @input="setAddCommission(item.productId, 'adsCommission', ($event.target as HTMLInputElement).value)" /><span>%</span></label></td>
                  <td class="num"><button class="vg-icon-btn" :title="t('creatorHub.outreach.invite.remove')" @click="adding = adding.filter((row) => row.productId !== item.productId)"><Trash2 :size="14" /></button></td>
                </tr>
              </tbody>
            </table>
            <div class="co-picker">
              <div class="co-picker__head"><label class="vg-search" style="flex: 1"><Search :size="15" /><input v-model="query" class="vg-input" :placeholder="t('creatorHub.outreach.invite.searchProduct')" /></label><RefreshCw v-if="loading" :size="14" class="vg-spin vg-muted" /></div>
              <div class="co-picker__list">
                <div v-if="!options.length && !loading" class="co-picker__item vg-muted">{{ t('creatorHub.outreach.invite.noProducts') }}</div>
                <div v-for="option in options" :key="option.productId" class="co-picker__item">
                  <img v-if="option.thumb" class="co-thumb" :src="option.thumb" alt="" referrerpolicy="no-referrer" /><span v-else class="co-thumb" />
                  <span class="vg-list__main"><span class="vg-list__title vg-ellipsis">{{ option.title }}</span><span class="vg-list__sub">{{ priceText(option) }}</span></span>
                  <span v-if="current.some((item) => item.productId === option.productId)" class="vg-pill">{{ t('creatorHub.outreach.groups.inGroups') }}</span>
                  <button v-if="pickedIds.has(option.productId)" class="vg-btn vg-btn--xs vg-btn--ghost" disabled><Check :size="12" />{{ t('creatorHub.outreach.invite.added') }}</button>
                  <button v-else class="vg-btn vg-btn--xs vg-btn--soft" @click="add(option)"><Plus :size="12" />{{ t('creatorHub.outreach.invite.add') }}</button>
                </div>
              </div>
            </div>
          </template>

          <table v-else class="vg-table vg-table--compact co-ptable">
            <tbody>
              <tr v-for="item in current" :key="item.productId" :class="{ 'cg-strike': mode === 'remove' && removing.has(item.productId) }">
                <td><div class="vg-row"><img v-if="thumb(item.productId)" class="co-thumb" :src="thumb(item.productId)" alt="" referrerpolicy="no-referrer" /><span v-else class="co-thumb" /><span class="vg-list__main co-title"><span class="vg-list__title vg-ellipsis">{{ title(item.productId) }}</span><span class="vg-list__sub">{{ t('creatorHub.outreach.groups.inNGroups', { n: item.groups }) }}<template v-if="item.commission != null"> · {{ item.commission }}%</template><template v-if="item.adsCommission != null"> · {{ t('creatorHub.outreach.groups.adsNote', { value: item.adsCommission }) }}</template></span></span></div></td>
                <td class="num">
                  <button v-if="mode === 'remove'" class="vg-btn vg-btn--xs" :class="removing.has(item.productId) ? 'vg-btn--soft' : 'vg-btn--outline'" @click="toggleRemove(item.productId)"><Trash2 :size="12" />{{ removing.has(item.productId) ? t('creatorHub.outreach.groups.undoRemove') : t('creatorHub.outreach.invite.remove') }}</button>
                  <label v-else class="co-commission" :class="{ 'vg-input--error': commissions[item.productId] != null && badCommission(commissions[item.productId]) }"><Percent :size="12" class="vg-muted" /><input type="number" min="1" max="80" step="0.5" :value="commissions[item.productId] ?? item.commission" :aria-label="t('creatorHub.outreach.invite.commission')" @input="setCommission(item.productId, ($event.target as HTMLInputElement).value)" /><span>%</span></label>
                </td>
              </tr>
            </tbody>
          </table>

          <div v-if="mode === 'remove' && removing.size >= current.length && current.length" class="vg-notice vg-notice--warning"><Info :size="16" /><span>{{ t('creatorHub.outreach.groups.lastProduct') }}</span></div>
          <div class="co-pace"><Info :size="15" /><span>{{ t('creatorHub.outreach.groups.productsNote', { max: GROUP_PRODUCT_MAX }) }}</span></div>
          <div v-if="error" class="vg-notice vg-notice--danger"><Info :size="16" /><span>{{ error }}</span></div>
        </div>
        <div class="vg-dialog__foot">
          <span class="co-tip"><Info :size="13" />{{ t('creatorHub.outreach.groups.checkAfter') }}</span>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn vg-btn--outline" :disabled="busy" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
            <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--primary" :disabled="busy || !changeCount || invalid" data-testid="creator-outreach-products-start" @click="start"><RefreshCw v-if="busy" :size="14" class="vg-spin" /><Package v-else :size="14" />{{ t('creatorHub.outreach.groups.productsStart', { n: formatCount(changeCount), groups: picked.length }) }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
