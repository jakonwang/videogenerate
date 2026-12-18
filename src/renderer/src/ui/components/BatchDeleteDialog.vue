<script setup lang="ts">
import { LoaderCircle, Trash2, X } from 'lucide-vue-next'

defineProps<{
  open: boolean
  count: number
  busy?: boolean
}>()

const emit = defineEmits<{
  close: []
  confirm: []
}>()

const labels = {
  title: '\u6279\u91cf\u5220\u9664\u4efb\u52a1',
  description: '\u9009\u4e2d\u7684\u4efb\u52a1\u5c06\u4ece\u5f53\u524d\u4efb\u52a1\u5e93\u4e2d\u79fb\u9664\u3002',
  selectedPrefix: '\u5df2\u9009\u62e9',
  selectedSuffix: '\u4e2a\u4efb\u52a1',
  fileNote: '\u672c\u5730\u5df2\u751f\u6210\u6216\u4e0b\u8f7d\u7684\u5a92\u4f53\u6587\u4ef6\u4e0d\u4f1a\u81ea\u52a8\u5220\u9664\u3002',
  cancel: '\u53d6\u6d88',
  confirm: '\u786e\u8ba4\u6279\u91cf\u5220\u9664',
  deleting: '\u6b63\u5728\u5220\u9664...',
} as const
</script>

<template>
  <div v-if="open" class="vg-scope vg-backdrop batch-delete-dialog" @click.self="!busy && emit('close')">
    <section class="vg-dialog batch-delete-dialog__panel" role="alertdialog" aria-modal="true" aria-labelledby="batch-delete-title" aria-describedby="batch-delete-desc">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon batch-delete-dialog__icon"><Trash2 :size="26" /></span>
          <div>
            <h2 id="batch-delete-title">{{ labels.title }}</h2>
            <p>{{ labels.description }}</p>
          </div>
        </div>
        <button type="button" class="vg-icon-btn" :aria-label="labels.cancel" :disabled="busy" @click="emit('close')"><X :size="20" /></button>
      </header>
      <div class="vg-dialog__body">
        <div class="batch-delete-dialog__summary">
          <span>{{ labels.selectedPrefix }}</span>
          <strong>{{ count }} <small>{{ labels.selectedSuffix }}</small></strong>
        </div>
        <p id="batch-delete-desc" class="batch-delete-dialog__note">{{ labels.fileNote }}</p>
      </div>
      <footer class="vg-dialog__foot">
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" :disabled="busy" @click="emit('close')">{{ labels.cancel }}</button>
          <button type="button" class="vg-btn batch-delete-dialog__confirm" :disabled="busy || !count" @click="emit('confirm')">
            <LoaderCircle v-if="busy" class="h-4 w-4 animate-spin" />
            <Trash2 v-else class="h-4 w-4" />
            {{ busy ? labels.deleting : labels.confirm }}
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.batch-delete-dialog{z-index:130}
.batch-delete-dialog__panel{max-width:560px}
.batch-delete-dialog__icon{color:var(--theme-danger)}
.batch-delete-dialog__summary{display:flex;flex-direction:column;gap:4px}
.batch-delete-dialog__summary span{font-size:14px;color:var(--theme-text-muted)}
.batch-delete-dialog__summary strong{font-size:22px;font-weight:700;color:var(--theme-text)}
.batch-delete-dialog__summary small{font-size:15px;font-weight:500;color:var(--theme-text-secondary)}
.batch-delete-dialog__note{margin:0;padding:12px 14px;border:1px solid color-mix(in srgb,var(--theme-danger) 30%,var(--theme-border));border-radius:10px;background:var(--theme-danger-soft);color:var(--theme-danger-text);font-size:13px;line-height:1.6}
.vg-dialog__foot-actions .batch-delete-dialog__confirm,.vg-dialog__foot-actions .batch-delete-dialog__confirm:hover:not(:disabled){background: color-mix(in srgb, var(--km-danger) 22%, var(--km-danger-bg));border-color:transparent;color: var(--km-danger);font-weight:600}
</style>
