<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Plus, Sparkles, Trash2 } from 'lucide-vue-next'
import type { SourcingRun } from '../../../../../../shared/sourcingPick'
import SourcingNew from './SourcingNew.vue'
import SourcingResult from './SourcingResult.vue'
import SourcingCostBar from './SourcingCostBar.vue'
import PrConfirmDialog from '../PrConfirmDialog.vue'
import './sourcing.css'
import { sourcingIntent } from './sourcingIntent'

const emit = defineEmits<{ notify: [text: string, tone: 'info' | 'success' | 'error'] }>()

const mode = ref<'list' | 'new' | 'run'>('list')
const runId = ref('')
const runs = ref<SourcingRun[]>([])
const loaded = ref(false)
const removing = ref<SourcingRun | null>(null)
const removeBusy = ref(false)
const costTick = ref(0)
const yuan = (fen: number) => `¥${(fen / 100).toFixed(2)}`

const STATUS: Record<SourcingRun['status'], { label: string; tone: string }> = {
  reading: { label: '读取货源', tone: 'blue' },
  filtering: { label: '预筛中', tone: 'blue' },
  scoring: { label: 'AI 评分中', tone: 'blue' },
  done: { label: '已完成', tone: 'green' },
  failed: { label: '失败', tone: 'red' },
  cancelled: { label: '已停止', tone: 'amber' },
  interrupted: { label: '未跑完', tone: 'amber' },
}

async function loadRuns() {
  runs.value = await window.api.sourcingPick.listRuns()
  if ((!loaded.value && !runs.value.length) || sourcingIntent.value) mode.value = 'new'
  loaded.value = true
}

function open(id: string) {
  runId.value = id
  mode.value = 'run'
}

async function back() {
  mode.value = 'list'
  await loadRuns()
}

async function confirmRemove() {
  if (!removing.value) return
  removeBusy.value = true
  try {
    await window.api.sourcingPick.removeRun(removing.value.id)
    removing.value = null
    await loadRuns()
  } finally {
    removeBusy.value = false
  }
}

onMounted(() => void loadRuns())
</script>

<template>
  <div class="sp" data-testid="sp-panel">
    <SourcingCostBar :tick="costTick" />
    <template v-if="mode === 'list'">
      <div class="sp-bar">
        <div>
          <b style="font-size: 15px">爆款找货</b>
          <div class="sp-muted">给几张卖得好的图，AI 去货源里找像它、又便宜的款，打分后录入系统</div>
        </div>
        <div class="sp-bar__r"><button class="prd-btn prd-btn--primary" data-testid="sp-new" @click="mode = 'new'"><Plus :size="15" />新建挑款</button></div>
      </div>
      <section class="sp-card">
        <header class="sp-card__head"><span class="sp-card__icon"><Sparkles :size="15" /></span><h3>挑款记录</h3><span class="sp-muted">{{ runs.length }} 次</span></header>
        <div v-if="!runs.length" class="sp-muted" style="padding: 40px; text-align: center">还没有挑过款，点右上角「新建挑款」</div>
        <div v-else class="sp-runs">
          <div v-for="run in runs" :key="run.id" class="sp-run" data-testid="sp-run" @click="open(run.id)">
            <div class="sp-run__thumbs"><img v-if="run.profile.sampleImages[0]" :src="`vg://file?path=${encodeURIComponent(run.profile.sampleImages[0])}`" alt="" /><Sparkles v-else :size="16" /></div>
            <div style="min-width: 0"><b>{{ run.name }}<span v-if="run.origin" class="sp-from" :title="run.origin.label">竞店拆解</span></b><small>{{ run.source.label }}</small></div>
            <div><span class="prd-pill" :class="`prd-pill--${STATUS[run.status].tone}`">{{ STATUS[run.status].label }}</span></div>
            <div><b>{{ run.picked }}<small> / {{ run.total }} 款</small></b><small>入选 / 扫描</small></div>
            <div><b>{{ run.dataCost?.fen ? yuan(run.dataCost.fen) : '—' }}</b><small>数据费用</small></div>
            <small>{{ new Date(run.createdAt).toLocaleString() }}</small>
            <button class="prd-icon-btn prd-icon-btn--danger" title="删除" @click.stop="removing = run"><Trash2 :size="14" /></button>
          </div>
        </div>
      </section>
    </template>

    <template v-else-if="mode === 'new'">
      <div class="sp-bar">
        <button v-if="runs.length" class="prd-btn prd-btn--ghost prd-btn--sm" @click="back">← 挑款记录</button>
        <div><b style="font-size: 15px">新建挑款</b><div class="sp-muted">告诉系统什么样的款好卖 + 给一个货源，一屏填完就能开始</div></div>
      </div>
      <SourcingNew @started="open" @spent="costTick++" @notify="(text, tone) => emit('notify', text, tone)" />
    </template>

    <SourcingResult v-else :key="runId" :run-id="runId" @spent="costTick++" @back="back" @notify="(text, tone) => emit('notify', text, tone)" />

    <PrConfirmDialog
      :open="!!removing"
      title="删除挑款记录"
      :message="`「${removing?.name || ''}」的评分结果和下载的图片会一起删掉，画像不受影响。`"
      confirm-text="删除"
      :busy="removeBusy"
      @close="removing = null"
      @confirm="confirmRemove"
    />
  </div>
</template>
