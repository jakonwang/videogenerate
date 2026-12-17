<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { runStage, type SourcingRun } from '../../../../../../shared/sourcingPick'
import SourcingNew from './SourcingNew.vue'
import SourcingResult from './SourcingResult.vue'
import SourcingRuns from './SourcingRuns.vue'
import SourcingCostBar from './SourcingCostBar.vue'
import PrConfirmDialog from '../PrConfirmDialog.vue'
import PrPromptDialog from '../PrPromptDialog.vue'
import './sourcing.css'
import { sourcingIntent } from './sourcingIntent'

const emit = defineEmits<{ notify: [text: string, tone: 'info' | 'success' | 'error'] }>()

const api = window.api.sourcingPick
const router = useRouter()
const mode = ref<'list' | 'new' | 'run'>('list')
const runId = ref('')
const pickedOnly = ref(false)
const runs = ref<SourcingRun[]>([])
const loaded = ref(false)
const removing = ref<SourcingRun[]>([])
const removeBusy = ref(false)
const renaming = ref<SourcingRun | null>(null)
const busyId = ref('')
const costTick = ref(0)
const errorText = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

async function loadRuns() {
  runs.value = await api.listRuns()
  if ((!loaded.value && !runs.value.length) || sourcingIntent.value) mode.value = 'new'
  loaded.value = true
}

// 有正在挑的就隔几秒刷新一次进度
const anyRunning = computed(() => mode.value === 'list' && runs.value.some((run) => runStage(run) === 'running'))
let timer: ReturnType<typeof setInterval> | null = null
function stopTimer() {
  if (timer) clearInterval(timer)
  timer = null
}
watch(anyRunning, (value) => {
  stopTimer()
  if (value) timer = setInterval(() => void loadRuns().catch(() => undefined), 3000)
})
onBeforeUnmount(stopTimer)

function open(id: string, onlyPicked = false) {
  runId.value = id
  pickedOnly.value = onlyPicked
  mode.value = 'run'
}

async function back() {
  mode.value = 'list'
  await loadRuns()
}

async function act(run: SourcingRun, task: () => Promise<void>) {
  if (busyId.value) return
  busyId.value = run.id
  try {
    await task()
  } catch (error) {
    emit('notify', errorText(error), 'error')
  } finally {
    busyId.value = ''
  }
}

const resume = (run: SourcingRun) => act(run, async () => {
  await api.resume(run.id)
  open(run.id)
})

const exportRun = (run: SourcingRun) => act(run, async () => {
  emit('notify', '正在导出，取高清图约 1 分钟', 'info')
  const file = await api.exportExcel(run.id)
  const saved = await window.api.saveFileAs({ sourcePath: file.path, defaultFileName: file.fileName, title: '导出带图 Excel' })
  if (saved?.ok) emit('notify', `已导出 ${file.count} 款`, 'success')
})

const addToScheme = (run: SourcingRun) => act(run, async () => {
  const result = await api.addToResearch(run.id)
  emit('notify', `已建选品方案，${result.count} 款进入「确定商品」`, 'success')
  void router.push({ name: 'product-research-detail', params: { schemeId: result.schemeId } })
})

/** 照这次再挑一次：带上同一份画像和货源，用户改完再点「读取」，这一步不花钱 */
const again = (run: SourcingRun) => act(run, async () => {
  const profiles = await api.listProfiles()
  if (!profiles.some((item) => item.id === run.profileId)) emit('notify', '原来的画像已经删了，请先选一份画像', 'info')
  const isFile = run.source.kind === 'excel' || run.source.options?.mode === 'image'
  sourcingIntent.value = { keyword: isFile ? '' : run.source.input, at: Date.now(), kind: run.source.kind, profileId: run.profileId, limit: run.source.options?.limit, origin: run.origin }
  mode.value = 'new'
})

async function rename(name: string) {
  const run = renaming.value
  renaming.value = null
  if (!run || name === run.name) return
  await act(run, async () => {
    await api.renameRun(run.id, name)
    await loadRuns()
  })
}

async function confirmRemove() {
  if (!removing.value.length) return
  removeBusy.value = true
  try {
    for (const run of removing.value) await api.removeRun(run.id)
  } catch (error) {
    emit('notify', errorText(error), 'error')
  } finally {
    removing.value = []
    removeBusy.value = false
    await loadRuns()
  }
}
const removeMessage = computed(() => (removing.value.length > 1
  ? `这 ${removing.value.length} 次挑款的评分结果和下载的图片会一起删掉，不能恢复；画像不受影响。`
  : `「${removing.value[0]?.name || ''}」的评分结果和下载的图片会一起删掉，不能恢复；画像不受影响。`))

onMounted(() => void loadRuns())
</script>

<template>
  <div class="sp" data-testid="sp-panel">
    <SourcingRuns
      v-if="mode === 'list'"
      :runs="runs"
      :busy-id="busyId"
      @create="mode = 'new'"
      @open="(run, onlyPicked) => open(run.id, onlyPicked)"
      @resume="resume"
      @again="again"
      @rename="renaming = $event"
      @export="exportRun"
      @scheme="addToScheme"
      @remove="removing = $event"
    >
      <template #cost><SourcingCostBar :tick="costTick" /></template>
    </SourcingRuns>

    <template v-else-if="mode === 'new'">
      <div class="sp-bar">
        <button v-if="runs.length" class="prd-btn prd-btn--ghost prd-btn--sm" @click="back">← 挑款记录</button>
        <div><b style="font-size: 15px">新建挑款</b><div class="sp-muted">告诉系统什么样的款好卖 + 给一个货源，一屏填完就能开始</div></div>
        <div class="sp-bar__r"><SourcingCostBar :tick="costTick" /></div>
      </div>
      <SourcingNew @started="open" @spent="costTick++" @notify="(text, tone) => emit('notify', text, tone)" />
    </template>

    <SourcingResult v-else :key="runId" :run-id="runId" :picked-only="pickedOnly" @spent="costTick++" @back="back" @notify="(text, tone) => emit('notify', text, tone)" />

    <PrPromptDialog :open="!!renaming" title="改名" label="名称" :initial-value="renaming?.name || ''" confirm-text="保存" @close="renaming = null" @confirm="rename" />
    <PrConfirmDialog
      :open="!!removing.length"
      :title="removing.length > 1 ? `删除 ${removing.length} 次挑款记录` : '删除挑款记录'"
      :message="removeMessage"
      confirm-text="删除"
      :busy="removeBusy"
      @close="removing = []"
      @confirm="confirmRemove"
    />
  </div>
</template>
