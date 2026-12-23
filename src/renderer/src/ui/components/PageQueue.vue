<script lang="ts">
import { reactive } from 'vue'

/** 主进程报上来的：这件事前面还有几件（等了 3 秒才报，轮到了就没有） */
const waiting = reactive<Record<string, number>>({})
let listening = false
function listen() {
  if (listening) return
  listening = true
  window.api.pageQueue?.onChange?.(({ key, ahead }) => {
    if (ahead > 0) waiting[key] = ahead
    else delete waiting[key]
  })
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

/** 放在原来的加载文字那里：平时显示原来的文字；排队久了换成「前面还有 N 件在做」，可以取消 */
const props = withDefaults(defineProps<{ name: string; cancel?: boolean }>(), { cancel: true })
const emit = defineEmits<{ cancel: [] }>()
const { t } = useI18n()
listen()
const ahead = computed(() => waiting[props.name] || 0)
function stop() {
  void window.api.pageQueue?.cancel?.(props.name)
  emit('cancel')
}
</script>

<template>
  <template v-if="ahead"><span data-testid="page-queue">{{ t('pageQueue.ahead', { n: ahead }) }}</span>{{ ' ' }}<button v-if="cancel" type="button" class="vg-link" data-testid="page-queue-cancel" @click.stop="stop">{{ t('pageQueue.cancel') }}</button></template>
  <slot v-else />
</template>
