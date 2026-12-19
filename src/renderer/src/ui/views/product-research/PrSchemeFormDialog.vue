<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, reactive, ref, watch } from 'vue'
import { AlertCircle, FileSpreadsheet, FolderPlus, Info, Layers, NotebookPen, Search, Upload, X, XCircle } from 'lucide-vue-next'
import { MARKET_OPTIONS, formatFileSize, pickFile, readKeywordFile, splitKeywords, type SchemeFormValue } from './productResearchUtils'

const props = withDefaults(defineProps<{
  open: boolean
  mode?: 'create' | 'edit'
  initial?: Partial<SchemeFormValue> | null
  busy?: boolean
}>(), { mode: 'create', initial: null, busy: false })

const emit = defineEmits<{ close: []; submit: [value: SchemeFormValue, asDraft: boolean] }>()

const form = reactive({ name: '', need: '', market: 'VN', keywords: '', note: '' })
const errors = reactive<Record<string, string>>({})
const importedFile = ref<{ name: string; size: number; count: number } | null>(null)
const importing = ref(false)
const touched = ref(false)

const keywordList = computed(() => splitKeywords(form.keywords))
const isEdit = computed(() => props.mode === 'edit')

watch(() => props.open, (open) => {
  if (!open) return
  form.name = props.initial?.name || ''
  form.need = props.initial?.need || ''
  form.market = props.initial?.market || 'VN'
  form.keywords = (props.initial?.keywords || []).join('\n')
  form.note = props.initial?.note || ''
  importedFile.value = null
  touched.value = false
  for (const key of Object.keys(errors)) delete errors[key]
}, { immediate: true })

function validate(asDraft: boolean) {
  for (const key of Object.keys(errors)) delete errors[key]
  if (!form.name.trim()) errors.name = ut('k_fbe907e41b76')
  if (!asDraft) {
    if (!form.need.trim()) errors.need = ut('k_84b6dbadc9b8')
    else if (form.need.trim().length < 10) errors.need = ut('k_b3b24b5641ba')
    if (!isEdit.value && keywordList.value.length === 0) errors.keywords = '请至少填写 1 个搜索词'
  }
  if (keywordList.value.length > 200) errors.keywords = '搜索词最多 200 个'
  return Object.keys(errors).length === 0
}

watch(form, () => { if (touched.value) validate(false) })

async function importKeywords() {
  const file = await pickFile('.txt,.csv,.xlsx,.xls')
  if (!file) return
  importing.value = true
  try {
    const values = await readKeywordFile(file)
    const merged = splitKeywords([...keywordList.value, ...values].join('\n'))
    form.keywords = merged.join('\n')
    importedFile.value = { name: file.name, size: file.size, count: values.length }
    if (!values.length) errors.keywords = '文件中未读取到搜索词'
  } catch (error) {
    errors.keywords = `导入失败：${error instanceof Error ? error.message : String(error)}`
  } finally {
    importing.value = false
  }
}

function submit(asDraft: boolean) {
  touched.value = true
  if (!validate(asDraft) || props.busy) return
  emit('submit', {
    name: form.name.trim(),
    need: form.need.trim(),
    market: form.market,
    keywords: keywordList.value,
    note: form.note.trim(),
  }, asDraft)
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope prd-backdrop" @click.self="emit('close')">
      <div class="prd-dialog prd-dialog--wide" role="dialog" aria-modal="true">
        <div class="prd-dialog__head">
          <div class="prd-dialog__title">
            <span class="prd-dialog__title-icon"><FolderPlus :size="20" /></span>
            <div>
              <h2>{{ isEdit ? ut('k_b768eb838af2') : ut('k_4a3f094775e8') }}</h2>
              <p>{{ isEdit ? ut('k_f0ab7f71b42d') : ut('k_6afa1608120e') }}</p>
            </div>
          </div>
          <button class="prd-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="16" /></button>
        </div>

        <div class="prd-dialog__body">
          <section class="sf-section">
            <div class="sf-section__title"><Layers :size="16" />{{ ut('k_b122f813d551') }}</div>
            <div class="sf-grid">
              <div class="prd-field">
                <label>{{ ut('k_5fd61b9aa9cf') }}<span class="prd-req">*</span></label>
                <div class="sf-counter-input">
                  <input v-model="form.name" maxlength="50" class="prd-input" :class="{ 'prd-input--error': errors.name }" :placeholder="ut('k_81a3bca0a79e')" />
                  <span>{{ form.name.length }} / 50</span>
                </div>
                <span v-if="errors.name" class="prd-field__error"><AlertCircle :size="13" />{{ errors.name }}</span>
              </div>
              <div class="prd-field">
                <label>{{ ut('k_2dd7a9d2dafe') }}<span class="prd-req">*</span></label>
                <select v-model="form.market" class="prd-select">
                  <option v-for="option in MARKET_OPTIONS" :key="option.value" :value="option.value">{{ option.flag }} {{ option.label }} ({{ option.value }})</option>
                </select>
              </div>
            </div>
            <div class="prd-field">
              <label>{{ ut('k_814143236eef') }}<span class="prd-req">*</span></label>
              <textarea v-model="form.need" maxlength="500" rows="3" class="prd-textarea" :class="{ 'prd-input--error': errors.need }" :placeholder="ut('k_04dbc09c1714')" />
              <div class="sf-foot-row">
                <span v-if="errors.need" class="prd-field__error"><AlertCircle :size="13" />{{ errors.need }}</span>
                <span class="prd-field__counter">{{ form.need.length }} / 500</span>
              </div>
            </div>
          </section>

          <section v-if="!isEdit" class="sf-section">
            <div class="sf-section__title"><Search :size="16" />{{ ut('k_0727599ea658') }}</div>
            <div class="sf-kw">
              <div class="prd-field">
                <label>{{ ut('k_8e7107da9faa') }}<span class="prd-req">*</span></label>
                <textarea v-model="form.keywords" rows="6" class="prd-textarea" :class="{ 'prd-input--error': errors.keywords }" :placeholder="ut('k_2d8ce1257373')" />
                <div class="sf-foot-row">
                  <span v-if="errors.keywords" class="prd-field__error"><AlertCircle :size="13" />{{ errors.keywords }}</span>
                  <span class="prd-field__counter">{{ keywordList.length }} / 200</span>
                </div>
              </div>
              <div class="prd-field">
                <label>{{ ut('k_41b1fa786d4e') }}</label>
                <button class="prd-btn sf-import" :disabled="importing" @click="importKeywords"><Upload :size="15" />{{ importing ? ut('k_f950213ab758') : ut('k_04c96814725b') }}</button>
                <span class="sf-hint">{{ ut('k_d73a196c556c') }}</span>
                <div v-if="importedFile" class="sf-file">
                  <FileSpreadsheet :size="22" />
                  <div class="sf-file__meta"><b>{{ importedFile.name }}</b><small>{{ ut('k_e6cfa0d20eb3', [formatFileSize(importedFile.size), importedFile.count]) }}</small></div>
                  <button class="prd-icon-btn" :title="ut('k_26ca403d84e6')" @click="importedFile = null"><XCircle :size="15" /></button>
                </div>
              </div>
            </div>
          </section>

          <section class="sf-section">
            <div class="sf-section__title"><NotebookPen :size="16" />{{ ut('k_7326bdee6db7') }}</div>
            <div class="prd-field">
              <textarea v-model="form.note" maxlength="200" rows="2" class="prd-textarea" :placeholder="ut('k_e62f90dd48ca')" />
              <span class="prd-field__counter">{{ form.note.length }} / 200</span>
            </div>
          </section>
        </div>

        <div class="prd-dialog__foot">
          <span class="prd-dialog__tip"><Info :size="14" /><span><b class="sf-tip">{{ ut('k_3857afe0ca84') }}</b>{{ isEdit ? ut('k_d03bb0daa357') : ut('k_4acfcfcf0f7c') }}</span></span>
          <div class="prd-dialog__foot-actions">
            <button class="prd-btn prd-btn--outline" @click="emit('close')">{{ ut('k_4d0b4688c787') }}</button>
            <button v-if="!isEdit" class="prd-btn prd-btn--outline" :disabled="busy" @click="submit(true)">{{ ut('k_4cd30ef91e0b') }}</button>
            <button class="prd-btn prd-btn--primary" :disabled="busy" @click="submit(false)"><FolderPlus :size="15" />{{ isEdit ? ut('k_60b4ae9082a3') : busy ? ut('k_1680b04bf67f') : ut('k_68ffa1f27620') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.sf-section { display: flex; flex-direction: column; gap: 12px; }
.sf-section + .sf-section { padding-top: 18px; border-top: 1px solid var(--km-line); }
.sf-section__title { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; line-height: 22px; font-weight: 600; }
.sf-section__title svg { color: var(--km-muted); }
.sf-grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: 14px; }
.sf-counter-input { position: relative; }
.sf-counter-input .prd-input { width: 100%; padding-right: 60px; }
.sf-counter-input span { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); font-size: 12px; color: var(--theme-text-muted); }
.sf-foot-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.sf-foot-row .prd-field__counter { margin-left: auto; }
.sf-kw { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: 14px; }
.sf-import { height: 38px; }
.sf-hint { font-size: 12px; color: var(--theme-text-muted); line-height: 1.5; }
.sf-file { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: 8px; border: 1px solid var(--theme-border); background: var(--theme-panel); }
.sf-file > svg { color: var(--km-chart-1); flex-shrink: 0; }
.sf-file__meta { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.sf-file__meta b { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sf-file__meta small { font-size: 12px; color: var(--theme-text-muted); }
.sf-tip { color: var(--km-brand-text); font-weight: 600; }
@media (max-width: 720px) { .sf-grid, .sf-kw { grid-template-columns: 1fr; } }
</style>
