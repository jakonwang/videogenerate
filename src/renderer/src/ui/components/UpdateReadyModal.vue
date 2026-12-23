<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Download, X } from 'lucide-vue-next'

const props = defineProps<{
  open: boolean
  version: string
  /** 有值 = 不能自动安装（未签名的 Mac 版），按钮改成打开下载页 */
  downloadUrl?: string
}>()

const emit = defineEmits<{
  (e: 'restart'): void
  (e: 'dismiss'): void
}>()

const { t } = useI18n()

async function onRestart() {
  emit('restart')
  if (props.downloadUrl) {
    await window.api.shell.openExternal(props.downloadUrl).catch(() => undefined)
    return
  }
  try {
    await window.api.updater.quitAndInstall()
  } catch {
    // 主进程将退出；忽略
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope vg-backdrop update-ready-backdrop" @click.self="emit('dismiss')">
      <section class="vg-dialog update-ready-dialog" role="dialog" aria-modal="true" aria-labelledby="update-ready-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Download /></span>
            <div>
              <h2 id="update-ready-title">{{ downloadUrl ? t('update.manualTitle') : t('update.title') }}</h2>
              <p v-if="version">v{{ version }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="t('update.later')" @click="emit('dismiss')"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body">
          <p class="update-ready-body">{{ downloadUrl ? t('update.manualBody') : t('update.body') }}</p>
        </div>
        <footer class="vg-dialog__foot">
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" @click="emit('dismiss')">{{ t('update.later') }}</button>
            <button class="vg-btn vg-btn--primary" type="button" @click="onRestart">
              {{ downloadUrl ? t('update.download') : t('update.restartNow') }}
            </button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style>
.update-ready-backdrop { z-index: 2100; }
.update-ready-dialog { max-width: 480px; }
.update-ready-body { margin: 0; color: var(--theme-text-secondary); font-size: 14px; line-height: 1.6; }
</style>
