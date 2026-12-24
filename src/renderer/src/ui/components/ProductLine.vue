<script setup lang="ts">
import { AlertTriangle, Package } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'

/** 新建表单里「选了哪个商品」这一行：图、名字、说明、能不能做、换商品（图生视频、Muse创意室共用） */
defineProps<{ title: string; sub?: string; image?: string; ready?: boolean; problem?: string; button: string; testid?: string; canOpen?: boolean }>()
defineEmits<{ pick: []; open: []; broken: []; loaded: [event: Event] }>()
</script>

<template>
  <div class="pline">
    <component :is="canOpen ? 'button' : 'span'" :type="canOpen ? 'button' : undefined" class="pline__thumb" :aria-label="canOpen ? title : undefined" @click="canOpen && $emit('open')">
      <img v-if="image" :src="image" alt="" @error="$emit('broken')" @load="$emit('loaded', $event)" /><Package v-else :size="18" />
    </component>
    <span class="vg-list__main"><b class="vg-ellipsis" :title="title">{{ title }}</b><small v-if="problem" class="pline__bad"><AlertTriangle :size="13" />{{ problem }}</small><small v-else-if="sub">{{ sub }}</small></span>
    <span v-if="ready && !problem" class="km-tag success">{{ ut('k_lay_video_ready') }}</span>
    <span class="pline__btns"><slot /><button type="button" class="vg-btn" :data-testid="testid" @click="$emit('pick')">{{ button }}</button></span>
  </div>
</template>

<style scoped>
.pline { display: flex; align-items: center; gap: 14px; min-width: 0; }
.pline .vg-list__main { flex: 0 1 auto; }
.pline__btns { display: flex; gap: 8px; margin-left: auto; }
.pline__thumb { display: grid; place-items: center; width: 48px; height: 48px; flex-shrink: 0; padding: 0; overflow: hidden; border: 0; border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-muted); }
button.pline__thumb { cursor: pointer; }
.pline__thumb img { width: 100%; height: 100%; object-fit: cover; }
.pline b { font-size: 14px; font-weight: 600; }
.pline small { color: var(--km-muted); font-size: 13px; }
.pline .pline__bad { display: flex; align-items: center; gap: 5px; color: var(--km-warning); }
</style>
