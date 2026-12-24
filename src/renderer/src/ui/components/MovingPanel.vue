<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, ArchiveRestore, Check, FolderOpen, LoaderCircle, Package, X } from 'lucide-vue-next'
import type { MovingPlan, MovingResult, MovingSourceInfo } from '../../../../shared/moving'
import { errorText, formatSize } from '@/moving/util'

/** 设置 → 换电脑：旧电脑打包、新电脑恢复。真正的拷贝在软件重启后的搬家小窗口里做 */
const { t, locale } = useI18n()
const api = window.api.moving

type Busy = '' | 'pack' | 'restore' | 'change' | 'start'
const plan = shallowRef<MovingPlan | null>(null)
const info = shallowRef<MovingSourceInfo | null>(null)
const busy = ref<Busy>('')
/** 已经开始，等软件重启 */
const restarting = ref(false)
const error = ref('')

const open = computed(() => Boolean(plan.value || info.value))
const locked = computed(() => Boolean(busy.value) || restarting.value)
const enough = computed(() => (plan.value ?? info.value)?.enough ?? false)
const missing = computed(() => formatSize((plan.value ?? info.value)?.missingBytes ?? 0))
const notes = computed(() => (plan.value
  ? ['packStop', 'packRestart', 'loginStay', 'packSafe']
  : [...(info.value?.hasData ? ['keepOld'] : []), 'restoreRestart', 'relogin']))
const sizeText = (bytes: number, files: number) => t('settings.moving.sizeValue', { size: formatSize(bytes), files: files.toLocaleString(locale.value) })

/** 取消选择时返回 null，什么都不变 */
async function call<T extends object>(kind: Busy, work: () => Promise<MovingResult<T> | null>, then: (result: T) => void) {
  if (locked.value) return
  busy.value = kind
  error.value = ''
  try {
    const result = await work()
    if (!result) return
    if (result.ok) then(result)
    else error.value = result.error
  } catch (cause) {
    error.value = errorText(cause)
  } finally {
    busy.value = ''
  }
}

const pickPack = (kind: Busy = 'pack') => call(kind, () => api.pickPackDest(), (result) => { plan.value = result.plan })
const pickPackage = () => call('restore', () => api.pickPackage(), (result) => { info.value = result.info })
function change() {
  if (plan.value) return pickPack('change')
  const source = info.value?.source
  if (source) return call('change', () => api.pickTarget({ source }), (result) => { info.value = result.info })
}
function start() {
  if (!enough.value) return
  const packing = plan.value
  const restoring = info.value
  const work = () => (packing ? api.startPack({ dest: packing.dest }) : api.startRestore({ source: restoring!.source, target: restoring!.target }))
  void call('start', work, () => { restarting.value = true })
}
function close() {
  if (locked.value) return
  plan.value = null
  info.value = null
  error.value = ''
}

const onKeydown = (event: KeyboardEvent) => { if (event.key === 'Escape' && open.value) close() }
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="vg-stack moving" data-testid="moving-panel">
    <p class="vg-muted">{{ t('settings.moving.subtitle') }}</p>
    <div v-if="error && !open" class="vg-notice vg-notice--danger" role="alert"><AlertTriangle :size="16" /><span>{{ error }}</span></div>

    <section class="vg-card moving__card" data-testid="moving-pack">
      <div class="moving__text">
        <span class="vg-card__title"><Package :size="16" /> {{ t('settings.moving.packTitle') }}</span>
        <p class="vg-muted">{{ t('settings.moving.packDesc') }}</p>
      </div>
      <button type="button" class="vg-btn vg-btn--primary" :disabled="locked" @click="pickPack()">
        <LoaderCircle v-if="busy === 'pack'" :size="16" class="vg-spin" /> {{ busy === 'pack' ? t('settings.moving.reading') : t('settings.moving.packButton') }}
      </button>
    </section>

    <section class="vg-card moving__card" data-testid="moving-restore">
      <div class="moving__text">
        <span class="vg-card__title"><ArchiveRestore :size="16" /> {{ t('settings.moving.restoreTitle') }}</span>
        <p class="vg-muted">{{ t('settings.moving.restoreDesc') }}</p>
      </div>
      <button type="button" class="vg-btn" :disabled="locked" @click="pickPackage">
        <LoaderCircle v-if="busy === 'restore'" :size="16" class="vg-spin" /> {{ busy === 'restore' ? t('settings.moving.reading') : t('settings.moving.restoreButton') }}
      </button>
    </section>

    <Teleport to="body">
      <div v-if="open" class="vg-scope vg-backdrop" @mousedown.self="close">
        <section class="vg-dialog" role="dialog" aria-modal="true" aria-labelledby="moving-title" data-testid="moving-dialog">
          <header class="vg-dialog__head">
            <div class="vg-dialog__title">
              <span class="vg-dialog__title-icon"><Package v-if="plan" /><ArchiveRestore v-else /></span>
              <div><h2 id="moving-title">{{ t(plan ? 'settings.moving.confirmPack' : 'settings.moving.confirmRestore') }}</h2></div>
            </div>
            <button type="button" class="vg-icon-btn" :aria-label="t('settings.moving.close')" :disabled="locked" @click="close"><X :size="18" /></button>
          </header>
          <div class="vg-dialog__body">
            <dl class="vg-kv">
              <template v-if="plan">
                <dt>{{ t('settings.moving.where') }}</dt><dd>{{ plan.dest }}</dd>
                <dt>{{ t('settings.moving.size') }}</dt><dd>{{ sizeText(plan.bytes, plan.files) }}</dd>
                <dt>{{ t('settings.moving.free') }}</dt><dd>{{ formatSize(plan.freeBytes) }}</dd>
              </template>
              <template v-else-if="info">
                <dt>{{ t('settings.moving.from') }}</dt><dd>{{ info.manifest.fromName }}</dd>
                <dt>{{ t('settings.moving.packedAt') }}</dt><dd>{{ new Date(info.manifest.createdAt).toLocaleString(locale) }}</dd>
                <dt>{{ t('settings.moving.size') }}</dt><dd>{{ sizeText(info.manifest.bytes, info.manifest.files) }}</dd>
                <dt>{{ t('settings.moving.target') }}</dt><dd>{{ info.target }}</dd>
                <dt>{{ t('settings.moving.free') }}</dt><dd>{{ formatSize(info.freeBytes) }}</dd>
              </template>
            </dl>
            <ul class="moving__notes"><li v-for="note in notes" :key="note"><Check :size="16" /><span>{{ t(`settings.moving.${note}`) }}</span></li></ul>
            <div v-if="!enough" class="vg-notice vg-notice--danger" role="alert"><AlertTriangle :size="16" /><span>{{ t('settings.moving.notEnough', { size: missing }) }}</span></div>
            <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><AlertTriangle :size="16" /><span>{{ error }}</span></div>
          </div>
          <footer class="vg-dialog__foot">
            <button type="button" class="vg-btn" :disabled="locked" @click="change">
              <LoaderCircle v-if="busy === 'change'" :size="16" class="vg-spin" /><FolderOpen v-else :size="16" /> {{ t(plan ? 'settings.moving.changeFolder' : 'settings.moving.changeTarget') }}
            </button>
            <div class="vg-dialog__foot-actions">
              <button type="button" class="vg-btn" :disabled="locked" @click="close">{{ t('settings.moving.cancel') }}</button>
              <button type="button" class="vg-btn vg-btn--primary" :disabled="locked || !enough" data-testid="moving-start" @click="start">
                <LoaderCircle v-if="busy === 'start' || restarting" :size="16" class="vg-spin" /> {{ restarting ? t('settings.moving.restarting') : t(plan ? 'settings.moving.startPack' : 'settings.moving.startRestore') }}
              </button>
            </div>
          </footer>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.moving__card { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.moving__card .vg-btn { flex-shrink: 0; }
.moving__text { display: flex; min-width: 0; flex-direction: column; gap: 4px; }
.moving__notes { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; color: var(--km-body); font-size: var(--km-size-label); line-height: var(--km-line-label); }
.moving__notes li { display: flex; gap: 8px; }
.moving__notes svg { flex-shrink: 0; margin-top: 2px; color: var(--km-muted); }
@media (max-width: 640px) { .moving__card { flex-direction: column; align-items: flex-start; } }
</style>
