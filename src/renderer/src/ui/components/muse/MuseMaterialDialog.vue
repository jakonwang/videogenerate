<script setup lang="ts">
/** Pick derived product pictures (换景图) as references — same three-column picker as 图生视频 / tk创意室. */
import { m } from './museText'
import { computed, ref, watch } from 'vue'
import MaterialPickerDialog, { type MaterialPickerItem } from '../MaterialPickerDialog.vue'
import { museError } from './museLabels'

type Material = { id: string; localImagePath: string; usageStatus?: string; materialOrigin?: string }
const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: []; pick: [paths: string[]] }>()

const rows = ref<Material[]>([])
const selected = ref<string[]>([])
const error = ref('')
const loading = ref(false)
const busy = ref(false)

const fileName = (path: string) => String(path || '').split(/[\\/]/).pop() || path
const items = computed<MaterialPickerItem[]>(() => rows.value.map((item) => ({
  id: item.id,
  src: `vg://file?path=${encodeURIComponent(item.localImagePath)}&w=360`,
  name: fileName(item.localImagePath),
  used: item.usageStatus === 'used',
})))
const emptyText = computed(() => (error.value ? m(error.value) : loading.value ? m('正在读取…') : m('没有换景图')))

watch(() => props.open, async (open) => {
  if (!open) return
  selected.value = []
  rows.value = []
  error.value = ''
  loading.value = true
  try {
    const list: any = await window.api.productImageMaterials.listMaterials({ userId: 'desktop-local', filters: { category: 'all', usageStatus: 'all' } })
    rows.value = (Array.isArray(list) ? list : []).filter((item: any) => item.materialOrigin === 'derived' && String(item.localImagePath || '').trim())
  } catch (e) {
    error.value = museError(e)
  } finally {
    loading.value = false
  }
})

async function confirm() {
  const picked = rows.value.filter((item) => selected.value.includes(item.id))
  busy.value = true
  try {
    await Promise.all(picked.map((item) => window.api.productImageMaterials.updateUsageStatus({ userId: 'desktop-local', materialId: item.id, usageStatus: 'used' }).catch(() => null)))
  } finally {
    busy.value = false
  }
  emit('pick', picked.map((item) => item.localImagePath))
  emit('close')
}
</script>

<template>
  <MaterialPickerDialog
    v-model:selected="selected"
    :open="open"
    :items="items"
    :title="m('从换景图选图')"
    :description="m('选中的换景图会标记为已使用')"
    :confirm-label="m('添加')"
    :empty-text="emptyText"
    :busy="busy"
    test-id-prefix="muse"
    @close="emit('close')"
    @confirm="confirm"
  />
</template>
