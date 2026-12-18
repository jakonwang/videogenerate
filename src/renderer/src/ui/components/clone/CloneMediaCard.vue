<script setup lang="ts">
withDefaults(
  defineProps<{
    as?: string
  }>(),
  {
    as: 'div',
  },
)
</script>

<template>
  <component :is="as" class="media-card">
    <slot />
  </component>
</template>

<style scoped>
.media-card {
  border-radius: 18px;
  border: 1px solid color-mix(in srgb, var(--theme-tone-blue) 18%, transparent);
  background: var(--km-panel);
}
</style>
