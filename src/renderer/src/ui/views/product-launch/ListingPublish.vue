<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { isOwner } from '@/lib/teamAccess'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Activity, Check, ExternalLink, LoaderCircle, Plus, Send, Settings2, Store, X } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import type { ListingDraftView, ListingPublish, ListingPublishMode, ListingPublishStep, ListingShopOption } from '../../../../../shared/listingDraft'
import { isShopMarket, shopMarketOf } from '../../../../../shared/shopMarket'

/** 一键上新 · 发布到店铺：选店铺 → 存成商家后台草稿，或直接提交审核上架 → 看进度 */
const props = defineProps<{ draftIds: string[] }>()
const emit = defineEmits<{ edit: [id: string] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.${key}`, params)

const drafts = ref<ListingDraftView[]>([])
const shops = ref<ListingShopOption[]>([])
const chosenShops = ref<string[]>([])
const chosenDrafts = ref<string[]>([])
const gap = ref<[number, number]>([3, 8])
const busy = ref(false)
const error = ref('')
const mode = ref<ListingPublishMode>('draft')
const confirmLive = ref(false)
const DRAFT_STEPS: ListingPublishStep[] = ['images', 'create', 'saved', 'linked']
const LIVE_STEPS: ListingPublishStep[] = ['images', 'create', 'submit', 'linked']
const stepsOf = (entry: ListingPublish) => (entry.mode === 'live' ? LIVE_STEPS : DRAFT_STEPS)

const ready = computed(() => drafts.value.filter((draft) => draft.status === 'ready' || draft.status === 'published'))
const tracked = computed(() => drafts.value.filter((draft) => draft.publishes.length))
const marketName = (code: string) => t(`ai.launch.market.${code}`)
const draftMarkets = computed(() => [...new Set(ready.value.map((draft) => shopMarketOf(draft.market)))])
/** 选中的商品里，还没选到自己国家店铺的 */
const lostMarket = computed(() => {
  const regions = new Set(shops.value.filter((shop) => chosenShops.value.includes(shop.shopKey)).map((shop) => shop.region))
  return drafts.value.filter((draft) => chosenDrafts.value.includes(draft.id)).map((draft) => shopMarketOf(draft.market)).find((market) => !regions.has(market))
})
const canPublish = computed(() => chosenShops.value.length > 0 && chosenDrafts.value.length > 0 && !lostMarket.value && !busy.value)
const messageOf = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
const cover = (draft: ListingDraftView) => draft.images[0]?.path || draft.sourceImages[0] || ''
const stepIndex = (entry: ListingPublish) => (entry.step ? stepsOf(entry).indexOf(entry.step) : -1)
/** 已存草稿的还可以选去直接上架；已提交审核的不再列 */
const canPick = (draft: ListingDraftView) => !draft.publishes.some((entry) => entry.status === 'done' && (entry.mode === 'live' || mode.value === 'draft'))

async function load() {
  try {
    drafts.value = await window.api.listingDrafts.list()
  } catch (cause) {
    error.value = messageOf(cause)
  }
}

function toggle(list: string[], value: string) {
  const index = list.indexOf(value)
  if (index >= 0) list.splice(index, 1)
  else list.push(value)
}

async function publish() {
  if (!canPublish.value) return
  // 直接上架会真的提交审核，先让人确认一次
  if (mode.value === 'live' && !confirmLive.value) {
    confirmLive.value = true
    return
  }
  confirmLive.value = false
  busy.value = true
  error.value = ''
  try {
    drafts.value = await window.api.listingDrafts.publish({ ids: [...chosenDrafts.value], shopKeys: [...chosenShops.value], gapMinutes: [gap.value[0], gap.value[1]], mode: mode.value })
    chosenDrafts.value = []
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    busy.value = false
  }
}

async function cancel(id: string, shopKey: string) {
  await window.api.listingDrafts.cancelPublish({ id, shopKey }).catch((cause) => (error.value = messageOf(cause)))
  await load()
}

const openSeller = (shopKey: string, productId?: string) => window.api.sellerInventory.openSellerCenter(shopKey, productId ? `/product/edit/${productId}` : '/product/manage')
const router = useRouter()
const goShops = () => router.push('/shops/accounts')

let timer: ReturnType<typeof setInterval> | undefined
onMounted(async () => {
  const [list, settings] = await Promise.all([window.api.listingDrafts.shops().catch(() => []), window.api.listingDrafts.settings().catch(() => null)])
  shops.value = list
  if (settings) gap.value = settings.publishGapMinutes
  await load()
  chosenDrafts.value = props.draftIds.filter((id) => ready.value.some((draft) => draft.id === id && canPick(draft)))
  // 每个国家先选上一家登录着的店
  const picked = ready.value.filter((draft) => chosenDrafts.value.includes(draft.id)).map((draft) => shopMarketOf(draft.market))
  chosenShops.value = [...new Set(picked.length ? picked : draftMarkets.value.length ? draftMarkets.value : ['VN'])].flatMap((market) => list.find((shop) => shop.region === market && shop.loggedIn)?.shopKey || [])
  timer = setInterval(load, 3000)
})
onUnmounted(() => timer && clearInterval(timer))
</script>

<template>
  <div class="lpb" data-testid="listing-publish">
    <div v-if="error" class="vg-notice vg-notice--danger lpb__full" role="alert"><span>{{ error }}</span><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="error = ''"><X :size="14" /></button></div>

    <section class="vg-card lpb__card">
      <div class="lpb__head"><span class="lpb__ico"><Store :size="15" /></span><h3>{{ k('pickShops') }}</h3><small>{{ k('pickShopsHint') }}</small></div>
      <button v-for="shop in shops" :key="shop.shopKey" type="button" class="lpb__row" :class="{ 'is-on': chosenShops.includes(shop.shopKey) }" :disabled="!isShopMarket(shop.region)" @click="toggle(chosenShops, shop.shopKey)">
        <span class="lpb__box"><Check v-if="chosenShops.includes(shop.shopKey)" :size="12" /></span>
        <span class="lpb__ava">{{ shop.name.slice(0, 2).toUpperCase() }}</span>
        <span class="lpb__text"><b>{{ shop.name }}</b><small>{{ shop.region }} · {{ !isShopMarket(shop.region) ? k('onlyVN') : shop.loggedIn ? k('loggedIn') : k('needLogin') }}</small></span>
      </button>
      <p v-if="!shops.length" class="lpb__empty">{{ k('noShops') }}</p>
      <button type="button" class="vg-btn vg-btn--sm" @click="goShops"><Plus :size="13" />{{ k('addShop') }}</button>

      <div class="lpb__head lpb__head--sub"><span class="lpb__ico"><Send :size="15" /></span><h3>{{ k('pickDrafts') }}</h3><small>{{ k('pickDraftsHint') }}</small></div>
      <button v-for="draft in ready" :key="draft.id" type="button" class="lpb__row" :class="{ 'is-on': chosenDrafts.includes(draft.id) }" :disabled="!canPick(draft)" @click="toggle(chosenDrafts, draft.id)">
        <span class="lpb__box"><Check v-if="chosenDrafts.includes(draft.id)" :size="12" /></span>
        <span class="lpb__thumb"><img v-if="cover(draft)" :src="thumbnailUrl(cover(draft), 96)" alt="" /></span>
        <span class="lpb__text"><b>{{ draft.title }}</b><small><template v-if="draftMarkets.length > 1">{{ marketName(shopMarketOf(draft.market)) }} · </template>{{ draft.status === 'published' ? k('alreadyPublished') : k('readyToPublish') }}</small></span>
      </button>
      <p v-if="!ready.length" class="lpb__empty">{{ k('noReady') }}</p>
    </section>

    <section class="vg-card lpb__card">
      <div class="lpb__head"><span class="lpb__ico"><Settings2 :size="15" /></span><h3>{{ k('howPublish') }}</h3></div>
      <button type="button" class="lpb__mode" :class="{ 'is-on': mode === 'draft' }" role="radio" :aria-checked="mode === 'draft'" data-testid="listing-mode-draft" @click="mode = 'draft'; confirmLive = false"><b>{{ k('modeDraft') }}</b><span class="vg-pill vg-pill--accent">{{ k('recommended') }}</span><small>{{ k('modeDraftDesc') }}</small></button>
      <button type="button" class="lpb__mode" :class="{ 'is-on': mode === 'live' }" role="radio" :aria-checked="mode === 'live'" data-testid="listing-mode-live" @click="mode = 'live'"><b>{{ k('modeLive') }}</b><small>{{ k('modeLiveDesc') }}</small></button>
      <label class="lpb__gap"><span>{{ k('gap') }}</span><span><input v-model.number="gap[0]" type="number" min="0" class="vg-input vg-input--sm" /> – <input v-model.number="gap[1]" type="number" min="0" class="vg-input vg-input--sm" /> {{ k('gapUnit') }}</span></label>
      <small class="lpb__note">{{ k('linkBack') }}</small>
      <p v-if="chosenShops.length && lostMarket" class="vg-notice lpb__confirm" data-testid="listing-lost-market">{{ k('needMarketShop', { market: marketName(lostMarket) }) }}</p>
      <p v-if="confirmLive" class="vg-notice lpb__confirm" data-testid="listing-live-confirm">{{ k('liveConfirm', { drafts: chosenDrafts.length, shops: chosenShops.length }) }}</p>
      <button type="button" class="vg-btn vg-btn--primary vg-btn--lg vg-btn--block" :disabled="!canPublish" v-need="['products','editShopProducts']" data-testid="listing-publish-start" @click="publish"><LoaderCircle v-if="busy" :size="16" class="vg-spin" /><Send v-else :size="16" />{{ confirmLive ? k('liveConfirmButton') : mode === 'live' ? k('publishLiveCount', { drafts: chosenDrafts.length, shops: chosenShops.length }) : k('publishCount', { drafts: chosenDrafts.length, shops: chosenShops.length }) }}</button>
    </section>

    <section class="vg-card lpb__card">
      <div class="lpb__head"><span class="lpb__ico"><Activity :size="15" /></span><h3>{{ k('publishProgress') }}</h3></div>
      <template v-for="draft in tracked" :key="draft.id">
        <div v-for="entry in draft.publishes" :key="entry.shopKey" class="lpb__flow">
          <span class="lpb__thumb"><img v-if="cover(draft)" :src="thumbnailUrl(cover(draft), 96)" alt="" /></span>
          <div class="lpb__flow-body">
            <div class="lpb__flow-top"><b @click="emit('edit', draft.id)">{{ draft.title }}</b><span class="vg-pill" :class="entry.status === 'done' ? 'vg-pill--green' : entry.status === 'failed' ? 'vg-pill--red' : entry.status === 'running' ? 'vg-pill--blue' : ''">{{ entry.status === 'done' && entry.mode === 'live' ? k('pub.submitted') : k(`pub.${entry.status}`) }}</span></div>
            <small>{{ entry.shopName }}</small>
            <div class="lpb__pips"><span v-for="(step, index) in stepsOf(entry)" :key="step" :class="{ 'is-done': entry.status === 'done' || index < stepIndex(entry), 'is-now': entry.status === 'running' && index === stepIndex(entry) }">{{ k(`step.${step}`) }}</span></div>
            <small v-if="entry.error" class="lpb__err">{{ entry.error }}</small>
            <span class="lpb__acts">
              <button v-if="entry.tiktokProductId && isOwner()" type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="openSeller(entry.shopKey, entry.tiktokProductId)"><ExternalLink :size="12" />{{ k('openSeller') }}</button>
              <button v-if="entry.status === 'queued'" type="button" class="vg-btn vg-btn--ghost vg-btn--sm" v-need="['products','editShopProducts']" @click="cancel(draft.id, entry.shopKey)"><X :size="12" />{{ k('cancelQueued') }}</button>
            </span>
          </div>
        </div>
      </template>
      <p v-if="!tracked.length" class="lpb__empty">{{ k('noProgress') }}</p>
    </section>
  </div>
</template>

<style scoped>
.lpb { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 3fr) minmax(0, 4fr); gap: 14px; align-items: start; }
.lpb__full { grid-column: 1 / -1; }
.lpb__card { display: flex; flex-direction: column; gap: 8px; padding: 0 14px 14px; }
.lpb__head { display: flex; align-items: center; gap: 8px; margin: 0 -14px 4px; padding: 12px 14px; border-bottom: 1px solid var(--theme-divider); }
.lpb__head--sub { margin-top: 8px; border-top: 1px solid var(--theme-divider); }
.lpb__head h3 { margin: 0; font-size: 14px; font-weight: 600; }
.lpb__head small { margin-left: auto; font-size: 12px; color: var(--theme-text-muted); }
.lpb__ico { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 8px; background: var(--theme-accent-soft); color: var(--theme-control-selected-text); }
.lpb__row { display: flex; align-items: center; gap: 10px; padding: 9px 11px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-input); color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.lpb__row.is-on { border-color: var(--theme-accent); background: color-mix(in srgb, var(--theme-accent) 8%, var(--theme-input)); }
.lpb__row:disabled { opacity: .45; cursor: default; }
.lpb__box { display: grid; place-items: center; width: 18px; height: 18px; flex-shrink: 0; border: 1.5px solid var(--theme-border-control); border-radius: 6px; }
.lpb__row.is-on .lpb__box { border-color: var(--theme-accent); background: var(--theme-accent); color: var(--theme-on-accent-strong); }
.lpb__ava { display: grid; place-items: center; width: 32px; height: 32px; flex-shrink: 0; border-radius: 8px; background: var(--theme-accent-soft); color: var(--theme-control-selected-text); font-size: 12px; font-weight: 700; }
.lpb__thumb { width: 40px; height: 40px; flex-shrink: 0; overflow: hidden; border-radius: 8px; background: #fff; }
.lpb__thumb img { width: 100%; height: 100%; object-fit: cover; }
.lpb__text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lpb__text b { overflow: hidden; font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.lpb__text small, .lpb__empty, .lpb__note { font-size: 12px; color: var(--theme-text-muted); }
.lpb__empty { margin: 4px 0; }
.lpb__confirm { margin: 0; font-size: 13px; border-color: var(--km-warning); color: var(--km-warning); }
.lpb__mode { width: 100%; text-align: left; color: inherit; font: inherit; cursor: pointer; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 11px 12px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-input); font-size: 13px; }
.lpb__mode small { width: 100%; font-size: 12px; color: var(--theme-text-muted); }
.lpb__mode.is-on { border-color: var(--theme-accent); }
.lpb__gap { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: var(--theme-text-muted); }
.lpb__gap input { width: 64px; }
.lpb__flow { display: flex; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--theme-divider); }
.lpb__flow:last-of-type { border-bottom: 0; }
.lpb__flow-body { display: flex; flex: 1; flex-direction: column; gap: 4px; min-width: 0; }
.lpb__flow-top { display: flex; align-items: center; gap: 8px; }
.lpb__flow-top b { flex: 1; overflow: hidden; font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.lpb__flow-body > small { font-size: 12px; color: var(--theme-text-muted); }
.lpb__pips { display: flex; flex-wrap: wrap; gap: 4px; }
.lpb__pips span { padding: 1px 7px; border-radius: 6px; background: var(--theme-panel-soft); color: var(--theme-text-muted); font-size: 12px; }
.lpb__pips span.is-done { background: var(--theme-accent-soft); color: var(--theme-control-selected-text); }
.lpb__pips span.is-now { background: var(--km-info-bg); color: var(--km-info); }
.lpb__err { color: var(--theme-danger-text) !important; }
.lpb__acts { display: flex; gap: 4px; }
@media (max-width: 1180px) { .lpb { grid-template-columns: 1fr 1fr; } .lpb > :last-child { grid-column: 1 / -1; } }
@media (max-width: 860px) { .lpb { grid-template-columns: 1fr; } }
</style>
