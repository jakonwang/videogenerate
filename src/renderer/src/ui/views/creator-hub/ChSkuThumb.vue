<script setup lang="ts">
// 商品小图：平台图片地址会过期，打不开就换成图标，不留破图。
import { ImageOff, Package } from 'lucide-vue-next'
import { brokenAvatars } from './brokenAvatars'

defineProps<{ src?: string }>()
</script>

<template>
  <img v-if="src && !brokenAvatars.has(src)" class="vg-thumb vg-thumb--sm" :src="src" alt="" loading="lazy" referrerpolicy="no-referrer" @error="brokenAvatars.add(src)" />
  <span v-else class="vg-thumb vg-thumb--sm"><ImageOff v-if="src" :size="14" /><Package v-else :size="14" /></span>
</template>
