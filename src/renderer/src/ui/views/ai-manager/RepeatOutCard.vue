<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Crown, X } from 'lucide-vue-next'
import type { AiManagerCreatorShop } from '../../../../../shared/aiManager'

/** 复投名单里不再够条件的人：说明原因，勾选几位一起移出。成本没填全的只说明，不能勾 */
const props = defineProps<{ repeat: NonNullable<AiManagerCreatorShop['repeat']> }>()
const emit = defineEmits<{ changed: [] }>()
const { t } = useI18n()

const removed = ref(new Set<string>())
// 重新读到名单了：以新的为准
watch(() => props.repeat, () => { removed.value = new Set() })
const rows = computed(() => props.repeat.out.filter((row) => !removed.value.has(row.key)))
const weak = computed(() => rows.value.filter((row) => row.out.kind !== 'unsure'))
const picked = ref(new Set<string>())
const chosen = computed(() => weak.value.filter((row) => picked.value.has(row.key)).map((row) => row.key))
const all = computed(() => weak.value.length > 0 && chosen.value.length === weak.value.length)
const saving = ref(false)
const error = ref('')

function toggle(key: string) {
  const next = new Set(picked.value)
  if (!next.delete(key)) next.add(key)
  picked.value = next
}
const toggleAll = () => { picked.value = all.value ? new Set() : new Set(weak.value.map((row) => row.key)) }
async function remove() {
  const keys = chosen.value
  if (!keys.length || saving.value) return
  saving.value = true
  error.value = ''
  try {
    await window.api.tiktokCreatorHub.setRepeat({ keys, repeat: false })
    removed.value = new Set([...removed.value, ...keys])
    picked.value = new Set()
    emit('changed')
  } catch (cause) {
    error.value = String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-if="rows.length" class="aim-card aim-ro" data-testid="ai-manager-repeat-out">
    <div class="aim-card__hd">
      <h3><Crown :size="18" /> {{ t('creatorHub.ledger.repeatOut.title') }}</h3>
      <span class="aim-card__meta">{{ t('creatorHub.ledger.repeatOut.total', { total: Math.max(0, repeat.total - removed.size) }) }}</span>
    </div>
    <div v-if="weak.length" class="aim-ro__bar">
      <label><input type="checkbox" class="vg-checkbox" :checked="all" data-testid="ai-manager-repeat-all" @change="toggleAll" />{{ t('creatorHub.ledger.repeatOut.notice', { n: weak.length }) }}</label>
      <button type="button" class="vg-btn vg-btn--sm" :disabled="!chosen.length || saving" data-testid="ai-manager-repeat-remove" @click="remove"><X :size="14" />{{ t('creatorHub.ledger.repeatOut.remove') }}<template v-if="chosen.length"> · {{ chosen.length }}</template></button>
    </div>
    <p v-if="error" class="vg-notice vg-notice--danger">{{ error }}</p>
    <ul>
      <li v-for="row in rows" :key="row.key">
        <input v-if="row.out.kind !== 'unsure'" type="checkbox" class="vg-checkbox" :checked="picked.has(row.key)" :aria-label="row.handle" @change="toggle(row.key)" />
        <span v-else />
        <b>{{ row.nickname || row.handle }}<small>@{{ row.handle }}</small></b>
        <span class="km-tag" :class="row.out.kind === 'unsure' ? 'neutral' : 'warning'">{{ t(`creatorHub.ledger.repeatOut.${row.out.kind === 'unsure' ? 'unsureTag' : 'tag'}`) }}</span>
        <span class="aim-ro__why">{{ t(`creatorHub.ledger.repeatOut.${row.out.kind}`, { n: row.out.value, need: row.out.need }) }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.aim-ro { padding-bottom: 8px; }
.aim-ro__bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 18px 8px; font-size: 13px; color: var(--km-body); }
.aim-ro__bar label { display: flex; align-items: center; gap: 12px; }
.aim-ro > p { margin: 0 18px 8px; }
.aim-ro ul { max-height: 320px; margin: 0; padding: 0 18px; overflow-y: auto; list-style: none; }
.aim-ro li { display: grid; grid-template-columns: 16px minmax(0, 1fr) auto minmax(0, 1.4fr); align-items: center; gap: 12px; min-height: 52px; border-top: 1px solid var(--km-border); font-size: 13px; color: var(--km-text); }
.aim-ro li b { overflow: hidden; font-weight: 600; white-space: nowrap; text-overflow: ellipsis; }
.aim-ro li small { margin-left: 6px; font-size: 12px; font-weight: 400; color: var(--km-muted); }
.aim-ro__why { color: var(--km-muted); }
@media (max-width: 760px) { .aim-ro li { grid-template-columns: 16px minmax(0, 1fr) auto; padding: 8px 0; } .aim-ro__why { grid-column: 2 / -1; } }
</style>
