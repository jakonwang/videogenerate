<script setup lang="ts">
import { Cookie, ExternalLink, Loader2, Pencil, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-vue-next'
import { isOwner } from '@/lib/teamAccess'
import { useI18n } from 'vue-i18n'
import KmMenu from '@/ui/components/km/KmMenu.vue'
import type { CreatorHubShop, CreatorHubSyncProgress } from '../../../../../shared/creatorHub'
import { formatDateTime } from './creatorHubFormat'

defineProps<{ shops: CreatorHubShop[]; progress: Record<string, CreatorHubSyncProgress | null>; busy: Record<string, string> }>()
const emit = defineEmits<{
  add: []
  sync: [shop: CreatorHubShop]
  verify: [shop: CreatorHubShop]
  open: [shop: CreatorHubShop]
  updateCookie: [shop: CreatorHubShop]
  rename: [shop: CreatorHubShop]
  remove: [shop: CreatorHubShop]
}>()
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
        <button v-if="isOwner()" class="vg-btn vg-btn--sm" data-testid="creator-hub-add-shop" @click="emit('add')"><Plus :size="14" />{{ t('creatorHub.shops.add') }}</button>
      </div>
    </div>
    <div v-if="!shops.length" class="vg-empty">
      <span class="vg-empty__icon"><Cookie :size="26" /></span>
      <h3>{{ t('creatorHub.shops.emptyTitle') }}</h3>
      <p>{{ t('creatorHub.shops.emptyDesc') }}</p>
    </div>
    <!-- 不加横向滚动层：会把「更多」菜单裁掉 -->
    <div v-else>
      <table class="vg-table vg-table--compact">
        <thead>
          <tr>
            <th>{{ t('creatorHub.shops.colShop') }}</th>
            <th>{{ t('creatorHub.shops.colLogin') }}</th>
            <th>{{ t('creatorHub.shops.colCookie') }}</th>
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
            <td class="vg-muted">
              <div>{{ t('creatorHub.shops.importedAt', { time: formatDateTime(shop.cookieImportedAt) }) }}</div>
              <div v-if="shop.cookieExpiresAt">{{ t('creatorHub.shops.expiresAt', { time: formatDateTime(shop.cookieExpiresAt) }) }}</div>
            </td>
            <td>
              <div v-if="progress[shop.id]?.status === 'running'" class="ch-sync-cell">
                <span class="vg-muted">{{ progress[shop.id]?.stage ? t(`creatorHub.sync.stage.${progress[shop.id]?.stage}`) : t('creatorHub.shops.syncing') }}</span>
              <div class="vg-progress" :title="t('creatorHub.shops.syncing')">
                <div class="vg-progress__bar"><div class="vg-progress__fill" :style="{ width: `${progress[shop.id]?.total ? Math.min(100, Math.round(((progress[shop.id]?.rows || 0) / (progress[shop.id]?.total || 1)) * 100)) : 5}%` }" /></div>
                <span>{{ progress[shop.id]?.rows || 0 }}</span>
              </div>
              </div>
              <template v-else>
                <div class="vg-muted">{{ formatDateTime(shop.lastSyncAt) }}</div>
                <div v-if="shop.lastSyncError" class="ch-error-line" :title="shop.lastSyncError">{{ t('creatorHub.shops.syncFailed') }}</div>
              </template>
            </td>
            <td>
              <div class="vg-row ch-nowrap">
                <button class="vg-btn vg-btn--sm" :disabled="Boolean(busy[shop.id]) || progress[shop.id]?.status === 'running'" data-testid="creator-hub-sync" @click="emit('sync', shop)">
                  <Loader2 v-if="busy[shop.id] || progress[shop.id]?.status === 'running'" :size="12" class="vg-spin" /><RefreshCw v-else :size="12" />{{ t('creatorHub.shops.sync') }}
                </button>
                <KmMenu v-if="isOwner()" sm testid="creator-hub-shop-more">
                  <button type="button" :disabled="Boolean(busy[shop.id])" @click="emit('verify', shop)"><ShieldCheck :size="14" />{{ t('creatorHub.shops.verify') }}</button>
                  <button type="button" @click="emit('open', shop)"><ExternalLink :size="14" />{{ t('creatorHub.shops.openBackend') }}</button>
                  <button type="button" @click="emit('updateCookie', shop)"><Cookie :size="14" />{{ t('creatorHub.shops.updateCookie') }}</button>
                  <button type="button" @click="emit('rename', shop)"><Pencil :size="14" />{{ t('creatorHub.shops.rename') }}</button>
                  <button type="button" class="danger" @click="emit('remove', shop)"><Trash2 :size="14" />{{ t('creatorHub.shops.remove') }}</button>
                </KmMenu>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
