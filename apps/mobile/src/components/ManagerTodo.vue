<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { Bot, ChevronRight, CircleAlert, Clock, LoaderCircle, WifiOff } from 'lucide-vue-next'
import type { AiManagerProposal, AiManagerState } from '@shared/aiManager'
import { managerLineText } from '@/lib/managerText'
import { toast } from '@/lib/toast'

/**
 * 手机首页的店长卡：要你处理的、等你批准的（素材、发布、投放、上新、每周新款）。达人的在「经营 → 达人」里批。
 * 店长新增的种类手机不认识也照样显示标题和原因，批准只按编号交给电脑。
 */
type ManagerApi = {
  aiManagerState: () => Promise<AiManagerState>
  aiManagerApprove: (id: string) => Promise<unknown>
  aiManagerSkip: (id: string) => Promise<unknown>
}
const api = () => (window as unknown as { api?: { contentHub?: ManagerApi } }).api?.contentHub
const router = useRouter()

const state = shallowRef<AiManagerState | null>(null)
const words = shallowRef<unknown>(null)
const busy = ref('')
async function load() {
  const target = api()
  if (!target?.aiManagerState) return
  try {
    const [next, dict] = await Promise.all([target.aiManagerState(), words.value || import('@desktop-src/locales/ai-manager/zh-CN.json').then((mod) => mod.default)])
    words.value = dict
    state.value = next
  } catch { state.value = null }
}
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { void load(); timer = setInterval(() => void load(), 60_000) })
onBeforeUnmount(() => clearInterval(timer))

const waiting = computed(() => (state.value?.pending || []).filter((item) => item.status === 'pending' || item.status === 'running'))
const approvals = computed(() => waiting.value.filter((item) => item.area !== 'creators'))
const creatorCount = computed(() => waiting.value.length - approvals.value.length)
/** 「等你点头」的下面单独列了，不重复 */
const todo = computed(() => (state.value?.digest?.todo || []).filter((line) => typeof line === 'string' || line.lead !== 'waiting').map((line) => managerLineText(line, words.value)))

async function act(key: string, run: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = key
  try {
    const result = await run()
    toast((result as { queued?: boolean })?.queued ? '已排队，电脑开机后执行' : '已交给电脑去做')
    await load()
  } catch (error) {
    toast((error as Error)?.message || '没成功，请稍后再试')
  } finally {
    busy.value = ''
  }
}
const approve = (item: AiManagerProposal) => act(item.id, () => api()!.aiManagerApprove(item.id))
/** 要先补资料的：和电脑上「全部同意」跳过的同一口径，这里说明一句 */
const SOLO: Partial<Record<NonNullable<AiManagerProposal['solo']>, string>> = { need_size: '这款缺真实尺寸，先在电脑上补好再做', photo_small: '这款商品图太小，先在电脑上换清楚的', no_sample: '这款还没通过样片，先做一条看看' }
const skip = (item: AiManagerProposal) => act(item.id, () => api()!.aiManagerSkip(item.id))
</script>

<template>
  <section v-if="state && (approvals.length || creatorCount || todo.length)" class="m-section" data-testid="mobile-manager-todo">
    <div class="m-card mt">
      <div class="mt__hd"><Bot :size="16" />AI 店长<small v-if="waiting.length">{{ waiting.length }} 件等你批准</small></div>
      <p v-if="state.offline" class="mt__off"><WifiOff :size="13" />电脑没开，你的操作先排队</p>
      <p v-for="(line, index) in todo" :key="index" class="mt__todo"><CircleAlert :size="14" /><span>{{ line }}</span></p>
      <div v-for="item in approvals" :key="item.id" class="mt__item" :data-testid="`mobile-manager-${item.tool}`">
        <b>{{ item.title }}</b>
        <small>{{ item.reason }}</small>
        <small v-if="item.change">{{ item.change.label }}：{{ item.change.from }} → {{ item.change.to }}</small>
        <p v-if="item.claude" class="mt__claude" :class="{ hold: item.claude.verdict === 'hold' }"><b>{{ item.claude.verdict === 'hold' ? 'Claude：先别做' : 'Claude：可以做' }}</b> {{ item.claude.why }}</p>
        <small v-if="item.solo && SOLO[item.solo]">{{ SOLO[item.solo] }}</small>
        <span v-if="item.queued" class="mt__state"><Clock :size="12" />排队中</span>
        <span v-else-if="item.status === 'running'" class="mt__state"><LoaderCircle :size="12" class="spin" />在做</span>
        <span v-else-if="item.tool === 'reminder'" class="mt__btns"><small>要在电脑上处理</small><button type="button" class="m-btn m-btn--sm" :disabled="!!busy" @click="approve(item)">知道了</button></span>
        <span v-else class="mt__btns">
          <button type="button" class="m-btn m-btn--sm" :disabled="!!busy" @click="skip(item)">不要</button>
          <button type="button" class="m-btn m-btn--sm m-btn--primary" :disabled="!!busy" @click="approve(item)">同意</button>
        </span>
      </div>
      <button v-if="creatorCount" type="button" class="mt__more" @click="router.push('/business?tab=creators')">达人的事 {{ creatorCount }} 件<ChevronRight :size="16" /></button>
    </div>
  </section>
</template>

<style scoped>
.mt { padding: 14px; }
.mt__hd { display: flex; align-items: center; gap: 6px; font-size: 15px; font-weight: 700; }
.mt__hd small { margin-left: auto; color: var(--km-muted); font-size: 12px; font-weight: 400; }
.mt__off, .mt__todo { display: flex; gap: 6px; margin: 10px 0 0; font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
.mt__off { color: var(--km-warning); }
.mt__todo { color: var(--km-body); }
.mt__todo svg, .mt__off svg { flex: none; margin-top: 3px; color: var(--km-warning); }
.mt__item { display: flex; flex-direction: column; gap: 4px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--km-border); font-size: 14px; overflow-wrap: anywhere; }
.mt__item small { color: var(--km-muted); font-size: 12px; line-height: 1.5; }
.mt__claude { margin: 4px 0 0; padding: 8px 10px; border-radius: var(--km-radius-sm); background: var(--km-ai-bg); font-size: 12px; line-height: 1.5; }
.mt__claude b { color: var(--km-ai); }
.mt__claude.hold { background: var(--km-warning-bg); }
.mt__claude.hold b { color: var(--km-warning); }
.mt__btns { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-top: 4px; }
.mt__state { display: inline-flex; align-items: center; justify-content: flex-end; gap: 4px; color: var(--km-warning); font-size: 12px; }
.mt__more { display: flex; align-items: center; justify-content: space-between; width: 100%; margin-top: 12px; padding: 12px 0 0; border: 0; border-top: 1px solid var(--km-border); background: none; color: var(--km-text); font-size: 14px; }
</style>
