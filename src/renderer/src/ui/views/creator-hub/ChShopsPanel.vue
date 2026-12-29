<script setup lang="ts">
// 达人设置里的店铺清单：只看状态、同步；加店、改名、删除、更新登录统一在「店铺账号」
import { ArrowUpRight, Cookie, Loader2, Plus, RefreshCw } from 'lucide-vue-next'
import { canOpen, isOwner } from '@/lib/teamAccess'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop, CreatorHubSyncProgress } from '../../../../../shared/creatorHub'
import ChSyncTime from './ChSyncTime.vue'

defineProps<{ shops: CreatorHubShop[]; progress: Record<string, CreatorHubSyncProgress | null>; busy: Record<string, string> }>()
const emit = defineEmits<{
  sync: [shop: CreatorHubShop]
  /** 去「店铺账号」：带店就指到那家店，add = 直接加店 */
  accounts: [to: { shop?: string; add?: boolean }]
}>()
const canAccounts = canOpen('/shops')
const { t } = useI18n()

function loginTone(state: CreatorHubShop['loginState']) {
  return state === 'valid' ? 'success' : state === 'expired' ? 'danger' : 'warning'
}
</script>

<template>
  <section class="vg-card vg-card--flush ch-shops" data-testid="creator-hub-shops">
    <div class="vg-card__head">
      <span class="vg-card__title">{{ t('creatorHub.shops.title') }}<small>{{ t('creatorHub.shops.count', { count: shops.length }) }}</small></span>
      <div class="vg-card__actions">
        <button v-if="canAccounts" type="button" class="vg-btn vg-btn--sm" data-testid="creator-hub-go-accounts" @click="emit('accounts', {})">{{ t('creatorHub.shops.goAccounts') }}<ArrowUpRight :size="14" /></button>
      </div>
    </div>
    <div v-if="!shops.length" class="vg-empty">
      <span class="vg-empty__icon"><Cookie :size="26" /></span>
      <h3>{{ t('creatorHub.shops.emptyTitle') }}</h3>
      <p>{{ t('creatorHub.shops.emptyDesc') }}</p>
      <button v-if="isOwner() && canAccounts" type="button" class="vg-btn vg-btn--sm" data-testid="creator-hub-add-shop" @click="emit('accounts', { add: true })"><Plus :size="14" />{{ t('creatorHub.shops.add') }}</button>
    </div>
    <div v-else>
      <table class="vg-table vg-table--compact">
        <thead>
          <tr>
            <th>{{ t('creatorHub.shops.colShop') }}</th>
            <th>{{ t('creatorHub.shops.colLogin') }}</th>
            <th>{{ t('creatorHub.shops.colSync') }}</th>
            <th>{{ t('creatorHub.shops.colActions') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="shop in shops" :key="shop.id">
            <td>
              <div class="vg-list__main">
                <span class="vg-list__title">{{ shop.name }}</span>
                <span class="vg-list__sub vg-num">{{ shop.region }} · ID {{ shop.shopId || '-' }}<template v-if="shop.sellerName"> · {{ shop.sellerName }}</template></span>
              </div>
            </td>
            <td>
              <span class="km-tag" :class="loginTone(shop.loginState)">{{ t(`creatorHub.login.${shop.loginState}`) }}</span>
              <div v-if="shop.backend" class="vg-list__sub" :title="t('creatorHub.shops.backendHint')">{{ t(`creatorHub.shops.backend.${shop.backend}`) }}</div>
            </td>
            <td>
              <div v-if="progress[shop.id]?.status === 'running'" class="ch-sync-cell">
                <span class="vg-muted">{{ progress[shop.id]?.stage ? t(`creatorHub.sync.stage.${progress[shop.id]?.stage}`) : t('creatorHub.shops.syncing') }}</span>
              <div class="vg-progress" :title="t('creatorHub.shops.syncing')">
                <div class="vg-progress__bar"><div class="vg-progress__fill" :style="{ width: `${progress[shop.id]?.total ? Math.min(100, Math.round(((progress[shop.id]?.rows || 0) / (progress[shop.id]?.total || 1)) * 100)) : 5}%` }" /></div>
                <span>{{ progress[shop.id]?.rows || 0 }}</span>
              </div>
              </div>
              <ChSyncTime v-else :shop="shop" />
            </td>
            <td>
              <div class="vg-row ch-nowrap">
                <button class="vg-btn vg-btn--sm" :disabled="Boolean(busy[shop.id]) || progress[shop.id]?.status === 'running'" data-testid="creator-hub-sync" @click="emit('sync', shop)">
                  <Loader2 v-if="busy[shop.id] || progress[shop.id]?.status === 'running'" :size="12" class="vg-spin" /><RefreshCw v-else :size="12" />{{ t('creatorHub.shops.sync') }}
                </button>
                <button v-if="canAccounts && isOwner()" type="button" class="vg-btn vg-btn--sm" :data-testid="`creator-hub-shop-manage-${shop.id}`" @click="emit('accounts', { shop: shop.id })">{{ t(shop.loginState === 'expired' ? 'creatorHub.shops.updateCookie' : 'creatorHub.shops.manage') }}</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
