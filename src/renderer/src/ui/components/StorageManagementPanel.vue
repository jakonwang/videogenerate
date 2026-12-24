<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  CheckCircle2,
  Clock3,
  Database,
  Eye,
  FileClock,
  FolderLock,
  HardDrive,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-vue-next'
import type {
  StorageCategoryId,
  StorageCategorySnapshot,
  StorageCleanupResult,
} from '../../../../shared/storageManagement'
import { STORAGE_CATEGORY_IDS } from '../../../../shared/storageManagement'
import { storageCleanupChallenge } from '../../../../shared/storageManagement'

const { t } = useI18n()
const categorySnapshots = ref<Partial<Record<StorageCategoryId, StorageCategorySnapshot>>>({})
const categoryLoading = ref<Record<StorageCategoryId, boolean>>(Object.fromEntries(
  STORAGE_CATEGORY_IDS.map((categoryId) => [categoryId, true]),
) as Record<StorageCategoryId, boolean>)
const scannedAt = ref(0)
const cleaningCategoryId = ref<StorageCategoryId | ''>('')
const pendingCategory = ref<StorageCategorySnapshot | null>(null)
const destructiveConfirmed = ref(false)
const typedConfirmation = ref('')
const message = ref('')
const error = ref('')

const categoryMeta: Record<StorageCategoryId, { icon: typeof Database; risk: StorageCategorySnapshot['risk']; requiresRuntimeStop: boolean }> = {
  safe_cache: { icon: ShieldCheck, risk: 'safe', requiresRuntimeStop: false },
  temporary_files: { icon: Clock3, risk: 'safe', requiresRuntimeStop: false },
  preview_files: { icon: Eye, risk: 'caution', requiresRuntimeStop: false },
  diagnostic_logs: { icon: FileClock, risk: 'caution', requiresRuntimeStop: false },
  completed_project_artifacts: { icon: Database, risk: 'destructive', requiresRuntimeStop: false },
  managed_source_assets: { icon: FolderLock, risk: 'protected', requiresRuntimeStop: false },
  business_records: { icon: Database, risk: 'protected', requiresRuntimeStop: false },
  configuration_credentials: { icon: KeyRound, risk: 'protected', requiresRuntimeStop: false },
}

const RISK_TONE: Record<StorageCategorySnapshot['risk'], string> = { safe: 'success', caution: 'warning', destructive: 'danger', protected: 'neutral' }

const categoryGroupIds: Array<{ id: 'reclaimable' | 'advanced' | 'protected'; categoryIds: StorageCategoryId[] }> = [
  { id: 'reclaimable', categoryIds: ['safe_cache', 'temporary_files', 'preview_files', 'diagnostic_logs'] },
  { id: 'advanced', categoryIds: ['completed_project_artifacts'] },
  { id: 'protected', categoryIds: ['managed_source_assets', 'business_records', 'configuration_credentials'] },
]

const categories = computed(() => STORAGE_CATEGORY_IDS.map((id) => categorySnapshots.value[id] || {
  id,
  sizeBytes: 0,
  fileCount: 0,
  itemCount: 0,
  risk: categoryMeta[id].risk,
  available: false,
  requiresRuntimeStop: categoryMeta[id].requiresRuntimeStop,
  cleanupAllowed: categoryMeta[id].risk !== 'protected',
  requiresTypedConfirmation: categoryMeta[id].risk === 'destructive',
  backupRequired: false,
}))
const categoryGroups = computed(() => categoryGroupIds.map((group) => ({
  ...group,
  categories: group.categoryIds.map((id) => categories.value.find((item) => item.id === id)!),
})))
const loading = computed(() => Object.values(categoryLoading.value).some(Boolean))
const loadedCategoryCount = computed(() => STORAGE_CATEGORY_IDS.filter((id) => Boolean(categorySnapshots.value[id])).length)
const totalBytes = computed(() => categories.value.reduce((sum, item) => sum + item.sizeBytes, 0))
const pendingNeedsAcknowledgement = computed(() => pendingCategory.value?.risk === 'caution' || pendingCategory.value?.risk === 'destructive')
const pendingChallenge = computed(() => pendingCategory.value ? storageCleanupChallenge(pendingCategory.value.id) : '')
const pendingTypedConfirmationValid = computed(() => !pendingCategory.value?.requiresTypedConfirmation || typedConfirmation.value.trim() === pendingChallenge.value)

function formatBytes(value: number) {
  const bytes = Math.max(0, Number(value || 0))
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

function categoryKey(id: StorageCategoryId, field: 'label' | 'desc') {
  return `settings.storageManagement.categories.${id}.${field}`
}

function riskLabel(category: StorageCategorySnapshot) {
  return t(`settings.storageManagement.risks.${category.risk}`)
}

function normalizeCategorySnapshot(snapshot: StorageCategorySnapshot): StorageCategorySnapshot {
  const meta = categoryMeta[snapshot.id]
  return {
    ...snapshot,
    cleanupAllowed: typeof snapshot.cleanupAllowed === 'boolean' ? snapshot.cleanupAllowed : meta.risk !== 'protected',
    requiresTypedConfirmation: typeof snapshot.requiresTypedConfirmation === 'boolean'
      ? snapshot.requiresTypedConfirmation
      : meta.risk === 'destructive',
    backupRequired: typeof snapshot.backupRequired === 'boolean'
      ? snapshot.backupRequired
      : false,
  }
}

async function refresh(force = false) {
  error.value = ''
  const storageApi = window.api.storage as typeof window.api.storage & {
    getCategory?: (categoryId: StorageCategoryId, force?: boolean) => Promise<StorageCategorySnapshot>
  }
  if (typeof storageApi.getCategory !== 'function') {
    try {
      const fallbackOverview = await storageApi.getOverview()
      categorySnapshots.value = Object.fromEntries(fallbackOverview.categories.map((item: StorageCategorySnapshot) => [item.id, normalizeCategorySnapshot(item)]))
      categoryLoading.value = Object.fromEntries(STORAGE_CATEGORY_IDS.map((categoryId) => [categoryId, false])) as Record<StorageCategoryId, boolean>
      scannedAt.value = fallbackOverview.scannedAt
    } catch (cause: any) {
      categoryLoading.value = Object.fromEntries(STORAGE_CATEGORY_IDS.map((categoryId) => [categoryId, false])) as Record<StorageCategoryId, boolean>
      error.value = String(cause?.message || cause)
    }
    return
  }
  const failures: string[] = []
  await Promise.all(STORAGE_CATEGORY_IDS.map(async (categoryId) => {
    categoryLoading.value = { ...categoryLoading.value, [categoryId]: true }
    try {
      const snapshot = await storageApi.getCategory(categoryId, force)
      categorySnapshots.value = { ...categorySnapshots.value, [categoryId]: normalizeCategorySnapshot(snapshot) }
    } catch (cause: any) {
      failures.push(String(cause?.message || cause))
    } finally {
      categoryLoading.value = { ...categoryLoading.value, [categoryId]: false }
    }
  }))
  scannedAt.value = Date.now()
  if (failures.length) error.value = failures[0]
}

function requestCleanup(category: StorageCategorySnapshot) {
  if (!category.cleanupAllowed || !category.available || category.sizeBytes <= 0 || cleaningCategoryId.value) return
  pendingCategory.value = category
  destructiveConfirmed.value = category.risk === 'safe'
  typedConfirmation.value = ''
  message.value = ''
  error.value = ''
}

function closeConfirmation() {
  if (cleaningCategoryId.value) return
  pendingCategory.value = null
  destructiveConfirmed.value = false
  typedConfirmation.value = ''
}

async function confirmCleanup() {
  const category = pendingCategory.value
  if (!category || (pendingNeedsAcknowledgement.value && !destructiveConfirmed.value) || !pendingTypedConfirmationValid.value) return
  cleaningCategoryId.value = category.id
  error.value = ''
  message.value = ''
  try {
    const result = await window.api.storage.cleanup(category.id, typedConfirmation.value) as StorageCleanupResult
    categorySnapshots.value = Object.fromEntries(result.overview.categories.map((item: StorageCategorySnapshot) => [item.id, normalizeCategorySnapshot(item)]))
    scannedAt.value = result.overview.scannedAt
    message.value = t('settings.storageManagement.messages.cleaned', {
      size: formatBytes(result.reclaimedBytes),
      files: result.removedFiles,
    })
    if (result.warning) error.value = result.warning
    if (result.backupCreated) message.value += ` ${t('settings.storageManagement.messages.backupCreated')}`
    pendingCategory.value = null
  } catch (cause: any) {
    error.value = String(cause?.message || cause)
  } finally {
    cleaningCategoryId.value = ''
    destructiveConfirmed.value = false
    typedConfirmation.value = ''
  }
}

onMounted(() => {
  void refresh(false)
})
</script>

<template>
  <section class="storage-management-panel">
    <div class="vg-card storage-total">
      <HardDrive :size="20" />
      <div>
        <h2>{{ t('settings.storageManagement.title') }}</h2>
        <p>{{ t('settings.storageManagement.subtitle') }}</p>
      </div>
      <div class="storage-total__size">
        <span>{{ t('settings.storageManagement.total') }}</span>
        <strong class="vg-num">{{ loadedCategoryCount ? formatBytes(totalBytes) : '--' }}</strong>
        <small v-if="scannedAt">{{ t('settings.storageManagement.scannedAt', { time: new Date(scannedAt).toLocaleTimeString() }) }}</small>
      </div>
      <button class="vg-btn km-icon-btn" type="button" :disabled="loading || Boolean(cleaningCategoryId)" :title="t('settings.actions.refresh')" :aria-label="t('settings.actions.refresh')" @click="refresh(true)">
        <LoaderCircle v-if="loading" class="vg-spin" :size="15" />
        <RefreshCw v-else :size="15" />
      </button>
    </div>

    <div v-if="message" class="vg-notice vg-notice--accent storage-notice success"><CheckCircle2 :size="16" />{{ message }}</div>
    <div v-if="error" class="vg-notice vg-notice--danger storage-notice error"><X :size="16" />{{ error }}</div>

    <section v-for="group in categoryGroups" :key="group.id" class="storage-group">
      <header class="storage-group__header">
        <strong>{{ t(`settings.storageManagement.groups.${group.id}.label`) }}</strong>
        <span>{{ t(`settings.storageManagement.groups.${group.id}.desc`) }}</span>
      </header>
      <div class="vg-card vg-card--flush storage-list">
        <article v-for="category in group.categories" :key="category.id" class="storage-row" :data-storage-category="category.id">
          <component :is="categoryMeta[category.id].icon" :size="18" class="storage-row__icon" />
          <div class="storage-row__content">
            <div class="storage-row__title">
              <strong>{{ t(categoryKey(category.id, 'label')) }}</strong>
              <span class="km-tag" :class="RISK_TONE[category.risk]">{{ riskLabel(category) }}</span>
            </div>
            <p>{{ t(categoryKey(category.id, 'desc')) }}</p>
          </div>
          <div class="storage-row__size vg-num">
            <span v-if="categoryLoading[category.id]"><LoaderCircle class="vg-spin" :size="13" /> {{ t('settings.storageManagement.scanning') }}</span>
            <template v-else>
              <strong>{{ formatBytes(category.sizeBytes) }}</strong>
              <span>{{ t('settings.storageManagement.fileCount', { count: category.fileCount }) }}<template v-if="category.itemCount"> · {{ t('settings.storageManagement.itemCount', { count: category.itemCount }) }}</template></span>
            </template>
          </div>
          <button
            type="button"
            class="vg-btn vg-btn--sm cleanup-button"
            :disabled="categoryLoading[category.id] || !category.cleanupAllowed || !category.available || category.sizeBytes <= 0 || Boolean(cleaningCategoryId)"
            @click="requestCleanup(category)"
          >
            <LoaderCircle v-if="cleaningCategoryId === category.id" class="vg-spin" :size="14" />
            <ShieldCheck v-else-if="!category.cleanupAllowed" :size="14" />
            <Trash2 v-else :size="14" />
            {{ category.cleanupAllowed ? t('settings.storageManagement.clean') : t('settings.storageManagement.protected') }}
          </button>
        </article>
      </div>
    </section>

    <div v-if="pendingCategory" class="vg-scope vg-backdrop storage-dialog-backdrop" @click.self="closeConfirmation">
      <section class="vg-dialog storage-dialog" role="alertdialog" aria-modal="true" aria-labelledby="storage-dialog-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon storage-dialog__icon" :class="`risk-${pendingCategory.risk}`"><Trash2 /></span>
            <div>
              <h2 id="storage-dialog-title">{{ t('settings.storageManagement.confirmTitle') }}</h2>
              <p>{{ t(categoryKey(pendingCategory.id, 'desc')) }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :disabled="Boolean(cleaningCategoryId)" :aria-label="t('settings.storageManagement.cancel')" @click="closeConfirmation"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body">
          <div class="storage-dialog__summary">
            <span>{{ t(categoryKey(pendingCategory.id, 'label')) }}</span>
            <strong>{{ formatBytes(pendingCategory.sizeBytes) }}</strong>
          </div>
          <label v-if="pendingNeedsAcknowledgement" class="confirm-check">
            <input v-model="destructiveConfirmed" type="checkbox" />
            <span>{{ t(`settings.storageManagement.confirmations.${pendingCategory.id}`) }}</span>
          </label>
          <div v-if="pendingCategory.requiresTypedConfirmation" class="typed-confirmation">
            <label>{{ t('settings.storageManagement.typedConfirmationLabel') }}</label>
            <code>{{ pendingChallenge }}</code>
            <input v-model="typedConfirmation" class="vg-input" type="text" autocomplete="off" :placeholder="pendingChallenge" />
          </div>
          <div v-if="pendingCategory.backupRequired" class="backup-note">
            <ShieldCheck :size="15" />{{ t('settings.storageManagement.backupRequired') }}
          </div>
        </div>
        <footer class="vg-dialog__foot">
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" :disabled="Boolean(cleaningCategoryId)" @click="closeConfirmation">
              {{ t('settings.storageManagement.cancel') }}
            </button>
            <button
              class="vg-btn storage-dialog__danger"
              type="button"
              :disabled="Boolean(cleaningCategoryId) || (pendingNeedsAcknowledgement && !destructiveConfirmed) || !pendingTypedConfirmationValid"
              @click="confirmCleanup"
            >
              <LoaderCircle v-if="cleaningCategoryId" class="vg-spin" :size="16" />
              <Trash2 v-else :size="16" />
              {{ t('settings.storageManagement.confirmClean') }}
            </button>
          </div>
        </footer>
      </section>
    </div>
  </section>
</template>

<style scoped>
.storage-management-panel { display: flex; flex-direction: column; gap: 14px; color: var(--km-text); }
.storage-total { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto auto; gap: 14px; align-items: center; }
.storage-total > svg { color: var(--km-brand-text); }
.storage-total h2 { margin: 0; font-size: 15px; font-weight: var(--km-weight-title); }
.storage-total p { margin: 2px 0 0; color: var(--km-muted); font-size: 12px; }
.storage-total__size { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: flex-end; gap: 2px 10px; color: var(--km-muted); font-size: 12px; }
.storage-total__size strong { color: var(--km-text); font-size: 20px; font-weight: var(--km-weight-metric); }
.storage-group { display: flex; flex-direction: column; gap: 8px; }
.storage-group__header { display: flex; align-items: baseline; gap: 10px; }
.storage-group__header strong { font-size: 13px; font-weight: 600; }
.storage-group__header span { color: var(--km-muted); font-size: 12px; }
.storage-row { display: grid; grid-template-columns: 18px minmax(0, 1fr) auto 92px; gap: 14px; align-items: center; min-height: 60px; padding: 8px 16px; }
.storage-row + .storage-row { border-top: 1px solid var(--km-line); }
.storage-row__icon { color: var(--km-muted); }
.storage-row__title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.storage-row__title strong { font-size: 13px; font-weight: 600; }
.storage-row p { margin: 2px 0 0; color: var(--km-muted); font-size: 12px; line-height: 18px; }
.storage-row__size { display: flex; flex-direction: column; align-items: flex-end; color: var(--km-muted); font-size: 12px; line-height: 18px; }
.storage-row__size strong { color: var(--km-text); font-size: 14px; font-weight: 600; line-height: 20px; }
.storage-row__size > span { display: inline-flex; align-items: center; gap: 4px; }
@media (max-width: 760px) {
  .storage-total { grid-template-columns: 20px minmax(0, 1fr) auto; }
  .storage-total__size { grid-column: 2; grid-row: 2; justify-content: flex-start; }
  .storage-row { grid-template-columns: 18px minmax(0, 1fr) auto; }
  .storage-row__size { grid-column: 2; align-items: flex-start; }
}

.storage-dialog-backdrop { z-index: 2000; }
.storage-dialog { max-width: 520px; }
.storage-dialog__icon { color: var(--km-warning); }
.storage-dialog__icon.risk-safe { color: var(--km-brand-text); }
.storage-dialog__icon:is(.risk-destructive, .risk-protected) { color: var(--km-danger); }
.storage-dialog__summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 12px; border-radius: var(--km-radius-md); background: var(--km-raised); font-size: 13px; }
.confirm-check { display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: 8px; margin-top: 14px; color: var(--km-body); font-size: 13px; line-height: 1.5; }
.confirm-check input { width: 15px; height: 15px; margin: 2px 0 0; accent-color: var(--km-brand); }
.typed-confirmation { display: grid; gap: 8px; margin-top: 14px; }
.typed-confirmation label, .backup-note { color: var(--km-muted); font-size: 12px; }
.typed-confirmation code { width: fit-content; padding: 4px 8px; border-radius: var(--km-radius-sm); background: var(--km-raised); color: var(--km-text); font-size: 12px; }
.backup-note { display: flex; align-items: center; gap: 7px; margin-top: 12px; }
.vg-dialog__foot-actions .storage-dialog__danger { gap: 6px; border-color: transparent; background: var(--km-danger-bg); color: var(--km-danger); font-weight: 600; }
.vg-dialog__foot-actions .storage-dialog__danger:hover:not(:disabled) { background: color-mix(in srgb, var(--km-danger) 22%, var(--km-danger-bg)); }
</style>
