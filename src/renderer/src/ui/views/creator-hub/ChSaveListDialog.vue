<script setup lang="ts">
// 存进达人库：放进已有名单、新建名单，或只存进「全部」
import { ref, watch } from 'vue'
import { FolderPlus, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubListSummary } from '../../../../../shared/creatorHubFind'

const props = defineProps<{ open: boolean; count: number }>()
const emit = defineEmits<{ close: []; save: [payload: { listId?: string; newListName?: string }] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const lists = ref<CreatorHubListSummary[]>([])
const pick = ref('')
const name = ref('')
const busy = ref(false)

function defaultName() {
  const date = new Date()
  return t('creatorHub.find.lists.defaultName', { date: `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` })
}
watch(() => props.open, async (open) => {
  if (!open) return
  busy.value = false
  lists.value = await api.listLists().catch(() => [])
  pick.value = '__new'
  name.value = defaultName()
})
function save() {
  busy.value = true
  if (pick.value === '__new') emit('save', { newListName: name.value.trim() || defaultName() })
  else if (pick.value) emit('save', { listId: pick.value })
  else emit('save', {})
  setTimeout(() => { busy.value = false }, 1500)
}

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value, content: () => (pick.value === '__new' ? name.value : '') })
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog cf-dlg vg-dialog--sm" role="dialog" aria-modal="true" style="max-width: 480px" data-testid="creator-hub-save-list-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><FolderPlus :size="19" /></span>
            <div><h2>{{ t('creatorHub.find.saveLibrary') }}</h2><span class="co-who">{{ t('creatorHub.outreach.bar.selected', { count }) }}</span></div>
          </div>
          <button class="vg-icon-btn" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <div class="cf-row">
            <span>{{ t('creatorHub.find.lists.into') }}</span>
            <select v-model="pick" class="vg-select" style="flex: 1">
              <option value="__new">{{ t('creatorHub.find.lists.newOption') }}</option>
              <option value="">{{ t('creatorHub.find.lists.noList') }}</option>
              <option v-for="item in lists" :key="item.id" :value="item.id">{{ item.name }}（{{ item.count }}）</option>
            </select>
          </div>
          <div v-if="pick === '__new'" class="cf-row">
            <span>{{ t('creatorHub.find.lists.name') }}</span>
            <input v-model="name" class="vg-input" style="flex: 1" maxlength="40" @keydown.enter="save" />
          </div>
        </div>
        <div class="vg-dialog__foot">
          <span />
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
            <button class="vg-btn vg-btn--primary" :disabled="busy" data-testid="creator-hub-save-list-confirm" @click="save"><FolderPlus :size="14" />{{ t('creatorHub.actions.save') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
