<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Coins, Database, Zap } from 'lucide-vue-next'

/** 页面顶部的电商数据费用：今天 / 本月花了多少、扣了多少点、缓存省了几次 */
const props = withDefaults(defineProps<{ tick: number; title?: string; note?: string }>(), { title: '电商数据费用', note: '1688 每页 20 款约 ¥0.10，抖音搜索每页约 ¥0.25，24 小时内重复读取免费' })

type Usage = Awaited<ReturnType<typeof window.api.sourcingPick.dataUsage>>
const usage = ref<Usage | null>(null)
let timer: ReturnType<typeof setInterval> | null = null

const yuan = (fen: number) => `¥${(fen / 100).toFixed(2)}`

async function load() {
  try {
    // 网页版没有挑货源，竞品雷达那边用 contentHub.dataUsage（账号合计）
    const api = window.api as unknown as { sourcingPick?: { dataUsage: () => Promise<Usage> }; contentHub?: { dataUsage?: () => Promise<Usage> } }
    const load = api.sourcingPick?.dataUsage ?? api.contentHub?.dataUsage
    if (load) usage.value = await load()
  } catch {
    /* 拿不到就不显示 */
  }
}

watch(() => props.tick, () => void load())
onMounted(() => {
  void load()
  timer = setInterval(() => void load(), 10_000)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})
</script>

<template>
  <div v-if="usage" class="sp-costbar" data-testid="sp-costbar">
    <span class="sp-costbar__icon"><Database :size="15" /></span>
    <span class="sp-costbar__title">{{ title }}</span>
    <template v-if="usage.ready">
      <span class="sp-costbar__item">今天 <b data-testid="sp-cost-today">{{ yuan((usage.account || usage.local).today.fen) }}</b><small>{{ (usage.account || usage.local).today.calls }} 次</small></span>
      <span class="sp-costbar__item">本月 <b>{{ yuan((usage.account || usage.local).month.fen) }}</b><small>{{ (usage.account || usage.local).month.calls }} 次</small></span>
      <span v-if="(usage.account || usage.local).month.points" class="sp-costbar__item"><Coins :size="13" />扣 <b>{{ (usage.account || usage.local).month.points }}</b> 点</span>
      <span v-if="(usage.account || usage.local).month.cached" class="sp-costbar__item sp-costbar__item--save"><Zap :size="13" />缓存免费 {{ (usage.account || usage.local).month.cached }} 次</span>
      <span class="sp-costbar__hint">{{ usage.loggedIn ? '账号合计（含其他设备）' : '本机统计' }} · {{ note }}</span>
    </template>
    <span v-else class="sp-costbar__hint">登录 Klipmill 账号后可读取 1688、抖音电商、TikTok Shop 数据（按次扣点）；飞书表格和 Excel 不花钱</span>
  </div>
</template>
