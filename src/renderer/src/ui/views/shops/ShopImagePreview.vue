<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { X } from 'lucide-vue-next'

/** 店铺页的商品图放大预览：点遮罩、关闭按钮或按 Esc 关闭 */
defineProps<{ src: string; title?: string; sub?: string }>()
const emit = defineEmits<{ close: [] }>()
const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') emit('close') }
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="body">
    <div class="sip" data-testid="shop-image-preview" @click.self="emit('close')">
      <figure role="dialog" aria-modal="true">
        <header>
          <span><b>{{ title }}</b><small v-if="sub" :title="sub">{{ sub }}</small></span>
          <button type="button" class="sip__close" @click="emit('close')"><X :size="18" /></button>
        </header>
        <img :src="src" :alt="title || ''" />
      </figure>
    </div>
  </Teleport>
</template>

<style scoped>
.sip { position: fixed; inset: 0; z-index: 3000; display: grid; place-items: center; padding: 32px; background: rgb(0 0 0 / .72); backdrop-filter: blur(3px); }
.sip figure { margin: 0; display: flex; flex-direction: column; max-width: min(860px, 92vw); max-height: 92vh; overflow: hidden; border: 1px solid var(--theme-border); border-radius: 14px; background: var(--theme-panel, #0f1f1d); box-shadow: 0 24px 60px rgb(0 0 0 / .45); }
.sip header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 14px 12px 18px; border-bottom: 1px solid var(--theme-divider); }
.sip header > span { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.sip b { font-size: 15px; font-weight: 650; color: var(--theme-text); }
.sip small { font-size: 12px; color: var(--theme-text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sip__close { flex: none; display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: 8px; background: transparent; color: var(--theme-text-muted); cursor: pointer; }
.sip__close:hover { background: var(--theme-panel-soft); color: var(--theme-text); }
.sip img { display: block; min-width: 240px; max-width: 100%; max-height: calc(92vh - 60px); object-fit: contain; background: #000; }
</style>
