<script setup lang="ts">
/** 剧情创意几个弹窗共用的外壳：Esc、点空白处、焦点都由 useDialogLayer 管 */
import type { Component } from 'vue'
import { X } from 'lucide-vue-next'
import { useDialogLayer } from '../../composables/useDialogLayer'
import { askConfirm } from '@/lib/askUser'
import { sv } from './storyText'

const props = defineProps<{ title: string; desc?: string; icon: Component; wide?: boolean; busy?: boolean; dirty?: boolean; testid: string }>()
const emit = defineEmits<{ close: [] }>()
const { dialogEl, requestClose } = useDialogLayer({
  close: () => emit('close'),
  busy: () => Boolean(props.busy),
  dirty: () => Boolean(props.dirty),
  confirm: () => askConfirm(sv('dialog.discard'), { ok: sv('dialog.discardOk'), danger: true }),
})
</script>

<template>
  <Teleport to="body">
    <div class="vg-scope vg-backdrop" @mousedown.self="requestClose">
      <div ref="dialogEl" class="vg-dialog" :class="{ 'vg-dialog--wide': wide }" role="dialog" aria-modal="true" tabindex="-1" :aria-label="title" :data-testid="testid">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><component :is="icon" /></span>
            <div><h2>{{ title }}</h2><p v-if="desc">{{ desc }}</p></div>
          </div>
          <button type="button" class="vg-icon-btn" :title="sv('dialog.close')" :aria-label="sv('dialog.close')" @click="requestClose"><X :size="16" /></button>
        </header>
        <div class="vg-dialog__body"><slot /></div>
        <footer class="vg-dialog__foot">
          <slot name="foot"><span /></slot>
          <div class="vg-dialog__foot-actions">
            <button type="button" class="vg-btn" :disabled="busy" @click="requestClose">{{ sv('dialog.cancel') }}</button>
            <slot name="actions" />
          </div>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.vg-dialog:focus { outline: none; }
</style>
