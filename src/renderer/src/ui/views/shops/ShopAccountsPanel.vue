<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { can, canOpen, isOwner } from '@/lib/teamAccess'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { AlertTriangle, Boxes, Building2, ChevronRight, Cookie, ExternalLink, Info, Loader2, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, Users } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'
import KmFold from '@/ui/components/km/KmFold.vue'
import KmMenu from '@/ui/components/km/KmMenu.vue'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import type { SiShop } from '../../../../../shared/sellerInventory'
import ChCookieDialog from '../creator-hub/ChCookieDialog.vue'
import ChActionDialog from '../creator-hub/ChActionDialog.vue'
import ChSyncTime from '../creator-hub/ChSyncTime.vue'
import { creatorHubError } from '../creator-hub/creatorHubFormat'

/**
 * 店铺 → 账号: one place for every TikTok Shop login. The same stored login is used by 达人管理 (affiliate
 * center) and 销售与库存 (seller center). 达人设置里只列店铺，加店、改名、删除、更新登录都到这里。
 * ?shop=店铺id：直接指到这家店；?add=1：直接打开「添加店铺」。
 */
const { t, locale } = useI18n()
const router = useRouter()
const route = useRoute()
const pointed = ref('')
const shops = ref<CreatorHubShop[]>([])
const salesState = ref<Record<string, SiShop['state']>>({})
const loading = ref(false)
const busyId = ref('')
const notice = ref('')
const errorText = ref('')
const cookieDialog = ref<{ open: boolean; shop: CreatorHubShop | null }>({ open: false, shop: null })
const action = ref<{ kind: 'rename' | 'remove'; shop: CreatorHubShop } | null>(null)
const actionBusy = ref(false)

const expiredCount = computed(() => shops.value.filter((shop) => shop.loginState === 'expired').length)

function fmtTime(ms?: number) {
  if (!ms) return '—'
  return new Intl.DateTimeFormat(locale.value, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ms))
}

function loginTone(state: CreatorHubShop['loginState']) {
  return state === 'valid' ? 'success' : state === 'expired' ? 'danger' : 'neutral'
}

function flash(text: string) {
  notice.value = text
  setTimeout(() => { if (notice.value === text) notice.value = '' }, 3000)
}

/** 从别处指名来看某家店，或者直接来加店 */
async function followLink() {
  if (!route.path.endsWith('/shops/accounts')) return
  const { shop, add } = route.query
  if (!shop && !add) return
  if (add && isOwner()) cookieDialog.value = { open: true, shop: null }
  if (typeof shop === 'string' && shops.value.some((item) => item.id === shop)) {
    pointed.value = shop
    await nextTick()
    document.querySelector(`[data-shop-id="${CSS.escape(shop)}"]`)?.scrollIntoView({ block: 'center' })
  }
  void router.replace({ query: {} })
}

async function load() {
  loading.value = true
  errorText.value = ''
  try {
    const [list, sales] = await Promise.all([
      window.api.tiktokCreatorHub.listShops(),
      window.api.sellerInventory.listShops().catch(() => [] as SiShop[]),
    ])
    shops.value = list
    salesState.value = Object.fromEntries(sales.map((shop) => [shop.shopKey, shop.state]))
  } catch (error) {
    errorText.value = creatorHubError(error, t)
  } finally {
    loading.value = false
  }
}

async function run(shop: CreatorHubShop, task: () => Promise<unknown>) {
  busyId.value = shop.id
  errorText.value = ''
  try {
    await task()
  } catch (error) {
    errorText.value = creatorHubError(error, t)
  } finally {
    busyId.value = ''
  }
}

function verify(shop: CreatorHubShop) {
  return run(shop, async () => {
    const result = await window.api.tiktokCreatorHub.verifyShop(shop.id)
    flash(result.loginState === 'valid' ? t('shops.verifyOk', { name: shop.name }) : t('shops.verifyExpired', { name: shop.name }))
    await load()
  })
}

function openSeller(shop: CreatorHubShop) {
  return run(shop, () => window.api.sellerInventory.openSellerCenter(shop.id))
}

function openAffiliate(shop: CreatorHubShop) {
  return run(shop, async () => {
    const result = await window.api.tiktokCreatorHub.openBackend({ id: shop.id })
    if (result.loggedIn) return
    errorText.value = t('shops.verifyExpired', { name: shop.name })
    const list = await window.api.tiktokCreatorHub.listShops()
    shops.value = list
  })
}

/** 读一次达人数据（样品、达人、视频、订单）：可能要几分钟，卡片上转圈，别的照常能点 */
const canSync = can('tiktokCreatorHub.syncShop')
const syncing = ref<string[]>([])
async function syncCreators(shop: CreatorHubShop) {
  if (syncing.value.includes(shop.id)) return
  syncing.value = [...syncing.value, shop.id]
  try {
    await window.api.tiktokCreatorHub.syncShop({ id: shop.id })
  } catch (error) {
    errorText.value = creatorHubError(error, t)
  } finally {
    syncing.value = syncing.value.filter((id) => id !== shop.id)
    shops.value = await window.api.tiktokCreatorHub.listShops().catch(() => shops.value)
  }
}

async function onImported(payload: { shop: CreatorHubShop; merged: boolean }) {
  const updating = Boolean(cookieDialog.value.shop)
  cookieDialog.value = { open: false, shop: null }
  flash(updating || payload.merged ? t('shops.updated', { name: payload.shop.name }) : t('shops.added', { name: payload.shop.name }))
  await load()
  // 新加的店先读一次达人数据，和以前在达人设置里加店一样
  if (!payload.shop.lastSyncAt) void syncCreators(payload.shop)
}

async function confirmAction(value: string) {
  const current = action.value
  if (!current) return
  actionBusy.value = true
  try {
    if (current.kind === 'rename') { if (value && value !== current.shop.name) await window.api.tiktokCreatorHub.renameShop({ id: current.shop.id, name: value }) }
    else await window.api.tiktokCreatorHub.removeShop(current.shop.id)
    action.value = null
    await load()
  } catch (error) {
    errorText.value = creatorHubError(error, t)
  } finally {
    actionBusy.value = false
  }
}

onMounted(async () => { await load(); await followLink() })
watch(() => route.fullPath, () => { void followLink() })
</script>

<template>
  <section class="shops-page" data-testid="shops-accounts">
    <div class="shops-acc-head">
      <h2 class="vg-card__title">{{ t('creatorHub.shops.title') }}</h2>
      <button v-if="isOwner()" type="button" class="vg-btn vg-btn--primary" data-testid="shops-add" @click="cookieDialog = { open: true, shop: null }"><Plus :size="14" />{{ t('shops.add') }}</button>
    </div>

    <div v-if="expiredCount" class="vg-notice vg-notice--warning"><AlertTriangle :size="16" /><span>{{ t('shops.expiredNotice', { n: expiredCount }) }}</span></div>
    <div v-if="errorText" class="vg-notice vg-notice--danger"><AlertTriangle :size="16" /><span>{{ errorText }}</span></div>
    <div v-if="notice" class="vg-notice vg-notice--accent"><ShieldCheck :size="16" /><span>{{ notice }}</span></div>

    <section v-if="loading && !shops.length" class="vg-empty"><Loader2 :size="22" class="vg-spin" /></section>
    <section v-else-if="!shops.length" class="vg-card vg-empty shops-empty">
      <span class="vg-empty__icon"><Building2 :size="26" /></span>
      <h3>{{ t('shops.emptyTitle') }}</h3>
      <p>{{ t('shops.emptyDesc') }}</p>
    </section>

    <section v-else class="shops-grid">
      <article v-for="shop in shops" :key="shop.id" class="vg-card shops-card" :class="{ 'is-pointed': pointed === shop.id }" :data-shop-id="shop.id" :data-testid="`shop-card-${shop.id}`">
        <header class="shops-card__head">
          <span class="shops-card__avatar">{{ (shop.name || '?').slice(0, 1).toUpperCase() }}</span>
          <div class="shops-card__title">
            <strong class="vg-ellipsis" :title="shop.name">{{ shop.name }}</strong>
            <small class="shops-card__meta">{{ shop.region }}<template v-if="shop.shopCode"> · {{ shop.shopCode }}</template><template v-if="shop.sellerName"> · {{ shop.sellerName }}</template></small>
            <small class="shops-card__meta vg-num">ID {{ shop.shopId || '-' }}<span v-if="shop.backend" :title="t('creatorHub.shops.backendHint')"> · {{ t(`creatorHub.shops.backend.${shop.backend}`) }}</span></small>
          </div>
          <span class="km-tag" :class="loginTone(shop.loginState)">{{ t(`creatorHub.login.${shop.loginState}`) }}</span>
        </header>

        <dl class="shops-card__facts">
          <div><dt>{{ t('shops.cookieImported') }}</dt><dd>{{ fmtTime(shop.cookieImportedAt) }}</dd></div>
          <div><dt>{{ t('shops.cookieExpires') }}</dt><dd>{{ fmtTime(shop.cookieExpiresAt) }}</dd></div>
          <div><dt>{{ t('shops.lastVerified') }}</dt><dd>{{ fmtTime(shop.lastVerifiedAt) }}</dd></div>
        </dl>

        <div class="shops-card__uses">
          <button v-if="canOpen('/plugins/tiktok-creator-hub')" type="button" class="shops-use" @click="router.push({ path: '/plugins/tiktok-creator-hub', query: { shop: shop.id } })">
            <Users :size="14" /><span>{{ t('shops.useCreatorHub') }}</span><ChevronRight :size="14" class="shops-use__go" />
            <small v-if="syncing.includes(shop.id)" class="shops-use__busy"><Loader2 :size="12" class="vg-spin" />{{ t('creatorHub.shops.syncing') }}</small>
            <span v-else class="shops-use__time"><ChSyncTime :shop="shop" /></span>
          </button>
          <button type="button" class="shops-use" @click="router.push({ path: '/plugins/seller-inventory', query: { shop: shop.id } })">
            <Boxes :size="14" /><span>{{ t('shops.useSales') }}</span><ChevronRight :size="14" class="shops-use__go" />
            <small>{{ salesState[shop.id]?.lastSyncError ? t('shops.syncFailed') : t('shops.lastSync', { time: fmtTime(salesState[shop.id]?.lastSyncAt) }) }}</small>
          </button>
        </div>

        <footer class="shops-card__actions">
          <button v-if="isOwner()" type="button" class="vg-btn vg-btn--sm" :data-testid="`shop-cookie-${shop.id}`" @click="cookieDialog = { open: true, shop }"><Cookie :size="13" />{{ t('shops.updateCookie') }}</button>
          <button v-if="isOwner()" type="button" class="vg-btn vg-btn--sm" :disabled="busyId === shop.id" @click="verify(shop)"><Loader2 v-if="busyId === shop.id" :size="13" class="vg-spin" /><ShieldCheck v-else :size="13" />{{ t('shops.verify') }}</button>
          <button v-if="canSync" type="button" class="vg-btn vg-btn--sm" :disabled="syncing.includes(shop.id)" :data-testid="`shop-sync-${shop.id}`" @click="syncCreators(shop)"><Loader2 v-if="syncing.includes(shop.id)" :size="13" class="vg-spin" /><RefreshCw v-else :size="13" />{{ t('shops.syncCreators') }}</button>
          <span class="vg-toolbar__spacer"></span>
          <KmMenu v-if="isOwner()" sm up>
            <button type="button" @click="openSeller(shop)"><ExternalLink :size="14" />{{ t('shops.openSeller') }}</button>
            <button type="button" @click="openAffiliate(shop)"><ExternalLink :size="14" />{{ t('shops.openAffiliate') }}</button>
            <button type="button" @click="action = { kind: 'rename', shop }"><Pencil :size="14" />{{ t('shops.rename') }}</button>
            <button type="button" class="danger" @click="action = { kind: 'remove', shop }"><Trash2 :size="14" />{{ t('shops.remove') }}</button>
          </KmMenu>
        </footer>
      </article>
    </section>

    <KmFold :title="ut('k_lay_shops_login_how')" :icon="Info"><p class="shops-foot">{{ t('shops.subtitle') }}</p><p class="shops-foot">{{ t('shops.sharedHint') }}</p></KmFold>

    <ChCookieDialog :open="cookieDialog.open" :shop="cookieDialog.shop" @close="cookieDialog = { open: false, shop: null }" @imported="onImported" />
    <ChActionDialog
      :open="Boolean(action)"
      :title="action?.kind === 'remove' ? t('shops.removeTitle') : t('shops.rename')"
      :message="action?.kind === 'remove' ? t('creatorHub.shops.removeConfirm', { name: action?.shop.name }) : ''"
      :confirm-text="action?.kind === 'remove' ? t('shops.remove') : t('shops.save')"
      :danger="action?.kind === 'remove'"
      :input="action?.kind === 'rename' ? action.shop.name : null"
      :busy="actionBusy"
      @close="action = null"
      @confirm="confirmAction"
    />
  </section>
</template>

<style scoped>
.shops-page { display: flex; flex-direction: column; gap: 16px; }
.shops-acc-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.shops-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 400px), 1fr)); gap: 16px; }
.shops-card { display: flex; flex-direction: column; gap: 14px; padding: 18px 18px 0; }
.shops-card.is-pointed { outline: 1px solid var(--km-brand); }
.shops-card__head { display: flex; align-items: center; gap: 10px; min-width: 0; }
.shops-card__avatar { width: 32px; height: 32px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 13px; font-weight: 700; background: var(--km-raised); border: 1px solid var(--km-border); color: var(--km-body); }
.shops-card__title { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.shops-card__title strong { font-size: 14px; font-weight: 600; }
.shops-card__meta { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--km-muted); }
.shops-card__facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 0; padding: 12px 0; border-top: 1px solid var(--km-line); border-bottom: 1px solid var(--km-line); }
.shops-card__facts div { min-width: 0; padding: 0 12px; border-left: 1px solid var(--km-line); }
.shops-card__facts div:first-child { padding-left: 0; border-left: 0; }
.shops-card__facts dt { font-size: 12px; color: var(--km-muted); }
.shops-card__facts dd { margin: 3px 0 0; font-size: 13px; font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.shops-card__uses { display: flex; flex-direction: column; gap: 2px; margin: -4px -8px 0; }
.shops-use { display: grid; grid-template-columns: auto auto 1fr auto; align-items: center; column-gap: 8px; padding: 7px 8px; border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; font-size: 13px; text-align: left; cursor: pointer; transition: background .15s; }
.shops-use > svg:first-child { color: var(--km-muted); }
.shops-use small { grid-column: 3; grid-row: 1; justify-self: end; font-size: 12px; color: var(--km-muted); }
.shops-use__busy { display: inline-flex; align-items: center; gap: 4px; }
.shops-use__time { grid-column: 3; grid-row: 1; justify-self: end; font-size: 12px; text-align: right; }
.shops-use__go { grid-column: 4; color: var(--km-muted); opacity: .5; transition: opacity .15s, transform .15s; }
.shops-use:hover { background: var(--km-raised); }
.shops-use:hover .shops-use__go { opacity: 1; color: var(--km-brand-text); transform: translateX(2px); }
.shops-card__actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin: 0 -18px; padding: 10px 18px; border-top: 1px solid var(--km-line); }
.shops-empty { padding: 40px 20px; }
.shops-foot { margin: 0; color: var(--km-body); font-size: 13px; line-height: 1.6; }
</style>
