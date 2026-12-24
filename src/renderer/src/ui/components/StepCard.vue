<script setup lang="ts">
/** 新建表单里的一步：左上「序号 标题 小字」，右上放切换或按钮（图生视频、Muse创意室共用） */
defineProps<{ no: number; title: string; note?: string }>()
</script>

<template>
  <section class="vg-card step">
    <header class="step__head">
      <h2>{{ no }}&ensp;{{ title }}</h2>
      <small v-if="note">{{ note }}</small>
      <div v-if="$slots.actions" class="step__actions"><slot name="actions" /></div>
    </header>
    <slot />
  </section>
</template>

<style scoped>
.step { display: flex; flex-direction: column; gap: 14px; min-width: 0; padding: 14px 20px 18px; }
.step__head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; min-height: 32px; }
.step__head h2 { margin: 0; color: var(--km-text); font-size: 15px; font-weight: 700; line-height: 24px; }
.step__head small { color: var(--km-muted); font-size: 13px; }
.step__actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-left: auto; }
</style>
