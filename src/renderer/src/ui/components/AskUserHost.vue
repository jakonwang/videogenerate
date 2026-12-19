<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { AlertTriangle, CheckCircle2, CircleAlert, CircleHelp, Info, Pencil, X } from 'lucide-vue-next'
import { i18n } from '@/i18n'
import { askState, closeToast } from '@/lib/askUser'

const TEXT: Record<string, { confirm: string; input: string; ok: string; cancel: string; close: string }> = {
  'zh-CN': { confirm: '请确认', input: '请填写', ok: '确定', cancel: '取消', close: '关闭' },
  'en-US': { confirm: 'Please confirm', input: 'Enter a value', ok: 'OK', cancel: 'Cancel', close: 'Close' },
  'vi-VN': { confirm: 'Vui lòng xác nhận', input: 'Nhập nội dung', ok: 'Đồng ý', cancel: 'Hủy', close: 'Đóng' },
  'th-TH': { confirm: 'โปรดยืนยัน', input: 'กรอกข้อมูล', ok: 'ตกลง', cancel: 'ยกเลิก', close: 'ปิด' },
  'id-ID': { confirm: 'Harap konfirmasi', input: 'Masukkan isi', ok: 'OK', cancel: 'Batal', close: 'Tutup' },
  'ms-MY': { confirm: 'Sila sahkan', input: 'Masukkan isi', ok: 'OK', cancel: 'Batal', close: 'Tutup' },
  'ja-JP': { confirm: '確認してください', input: '入力してください', ok: 'OK', cancel: 'キャンセル', close: '閉じる' },
  'ko-KR': { confirm: '확인해 주세요', input: '입력해 주세요', ok: '확인', cancel: '취소', close: '닫기' },
}
const text = computed(() => TEXT[String(i18n.global.locale.value)] ?? TEXT['zh-CN']!)
const dialog = computed(() => askState.dialogs[0] ?? null)
const value = ref('')
const blocked = computed(() => dialog.value?.kind === 'text' && !dialog.value.allowEmpty && !value.value.trim())
const root = ref<HTMLElement | null>(null)
const TOAST_ICONS = { info: Info, success: CheckCircle2, warning: AlertTriangle, error: CircleAlert }
let before: HTMLElement | null = null

watch(dialog, async (next, previous) => {
  if (next && !previous) before = document.activeElement as HTMLElement | null
  if (!next) return before?.isConnected ? before.focus() : undefined
  value.value = next.value
  await nextTick()
  const target = root.value?.querySelector<HTMLElement>('[data-autofocus]')
  target?.focus()
  if (target instanceof HTMLInputElement) target.select()
}, { immediate: true })

function submit() {
  if (!dialog.value || blocked.value) return
  dialog.value.resolve(value.value)
}
const cancel = () => dialog.value?.resolve(null)

/** 焦点留在弹窗里；按键不往下面的页面和弹窗传 */
function onKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Escape') return cancel()
  if (event.key !== 'Tab') return
  const items = [...(root.value?.querySelectorAll<HTMLElement>('button:not(:disabled), input') ?? [])]
  const edge = event.shiftKey ? items[0] : items[items.length - 1]
  if (document.activeElement !== edge) return
  event.preventDefault()
  ;(event.shiftKey ? items[items.length - 1] : items[0])?.focus()
}
</script>

<template>
  <div v-if="dialog" ref="root" class="vg-scope vg-backdrop ask" @mousedown.self="cancel" @keydown="onKeydown">
    <form :key="dialog.id" class="vg-dialog vg-dialog--sm" :role="dialog.danger ? 'alertdialog' : 'dialog'" aria-modal="true" aria-labelledby="ask-title" aria-describedby="ask-text" data-testid="ask-dialog" @submit.prevent="submit">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon" :class="{ 'is-danger': dialog.danger }"><component :is="dialog.kind === 'text' ? Pencil : dialog.danger ? AlertTriangle : CircleHelp" /></span>
          <div><h2 id="ask-title">{{ dialog.title || (dialog.kind === 'text' ? text.input : text.confirm) }}</h2></div>
        </div>
        <button type="button" class="vg-icon-btn" :aria-label="text.close" @click="cancel"><X :size="18" /></button>
      </header>
      <div class="vg-dialog__body">
        <p id="ask-text" class="ask__text">{{ dialog.message }}</p>
        <input v-if="dialog.kind === 'text'" v-model="value" class="vg-input" data-autofocus aria-labelledby="ask-text" />
      </div>
      <footer class="vg-dialog__foot">
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" :data-autofocus="dialog.danger ? '' : undefined" @click="cancel">{{ text.cancel }}</button>
          <button type="submit" class="vg-btn" :class="dialog.danger ? 'vg-btn--danger' : 'vg-btn--primary'" :data-autofocus="dialog.danger || dialog.kind === 'text' ? undefined : ''" :disabled="blocked">{{ dialog.ok || text.ok }}</button>
        </div>
      </footer>
    </form>
  </div>
  <TransitionGroup tag="div" name="ask-toast" class="vg-scope ask-toasts" aria-live="polite">
    <div v-for="toast in askState.toasts" :key="toast.id" class="ask-toast" :class="`ask-toast--${toast.tone}`" :role="toast.tone === 'error' ? 'alert' : 'status'">
      <component :is="TOAST_ICONS[toast.tone]" :size="18" />
      <span>{{ toast.message }}</span>
      <button type="button" :aria-label="text.close" @click="closeToast(toast.id)"><X :size="16" /></button>
    </div>
  </TransitionGroup>
</template>

<style scoped>
/* 要盖住所有弹窗（投放抽屉用了 2147483000） */
.ask { z-index: 2147483200; }
.ask__text { margin: 0; font-size: 14px; line-height: 22px; color: var(--km-body); white-space: pre-line; overflow-wrap: anywhere; }
.vg-dialog__title-icon.is-danger { background: none; color: var(--km-danger); }
.ask-toasts { position: fixed; top: 60px; left: 50%; z-index: 2147483210; display: flex; flex-direction: column; align-items: center; gap: 8px; width: min(520px, calc(100vw - 32px)); transform: translateX(-50%); pointer-events: none; background: transparent; }
.ask-toast { display: flex; align-items: flex-start; gap: 10px; max-width: 100%; box-sizing: border-box; padding: 11px 12px 11px 14px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-raised); box-shadow: var(--km-shadow); color: var(--km-text); font-size: 14px; line-height: 20px; pointer-events: auto; }
.ask-toast svg { flex-shrink: 0; margin-top: 1px; color: var(--km-info); }
.ask-toast--success > svg { color: var(--km-success); }
.ask-toast--warning > svg { color: var(--km-warning); }
.ask-toast--error > svg { color: var(--km-danger); }
.ask-toast span { min-width: 0; max-height: 160px; overflow-y: auto; white-space: pre-line; overflow-wrap: anywhere; }
.ask-toast button { display: inline-flex; flex-shrink: 0; margin: 0; padding: 1px; border: 0; border-radius: 4px; background: transparent; cursor: pointer; }
.ask-toast button svg { margin: 0; color: var(--km-muted); }
.ask-toast button:hover svg { color: var(--km-text); }
.ask-toast-enter-active, .ask-toast-leave-active { transition: opacity var(--km-fast) var(--km-ease), transform var(--km-fast) var(--km-ease); }
.ask-toast-enter-from, .ask-toast-leave-to { opacity: 0; transform: translateY(-8px); }
</style>
