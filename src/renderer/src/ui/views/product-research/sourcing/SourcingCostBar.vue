<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, Database } from 'lucide-vue-next'
import { vFloatMenu } from '../floatMenu'

/** 电商数据费用：平时只是一个小按钮（本月花了多少），点开看今天、次数、扣点、缓存和单价 */
const props = withDefaults(defineProps<{ tick: number; title?: string; note?: string }>(), { title: '数据费', note: '1688 每页 20 款约 ¥0.10，抖音搜索每页约 ¥0.25，24 小时内重复读取免费' })

type Usage = Awaited<ReturnType<typeof window.api.sourcingPick.dataUsage>>
const usage = ref<Usage | null>(null)
const open = ref(false)
const sum = computed(() => usage.value && (usage.value.account || usage.value.local))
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
  <div v-if="usage && sum" class="sp-fee">
    <button type="button" class="sp-fee__btn" :aria-expanded="open" data-testid="sp-costbar" @click="open = !open">
      <Database :size="13" />{{ title }}<template v-if="usage.ready">&nbsp;本月 <b>{{ yuan(sum.month.fen) }}</b></template><ChevronDown :size="13" />
    </button>
    <template v-if="open">
      <div class="sp-fee__mask" @click="open = false" />
      <div v-float-menu class="sp-fee__pop" data-testid="sp-cost-pop">
        <template v-if="usage.ready">
          <dl>
            <div><dt>今天</dt><dd><b data-testid="sp-cost-today">{{ yuan(sum.today.fen) }}</b><small>{{ sum.today.calls }} 次</small></dd></div>
            <div><dt>本月</dt><dd><b>{{ yuan(sum.month.fen) }}</b><small>{{ sum.month.calls }} 次</small></dd></div>
            <div v-if="sum.month.points"><dt>本月扣点</dt><dd><b>{{ sum.month.points }}</b><small>点</small></dd></div>
            <div v-if="sum.month.cached"><dt>缓存免费</dt><dd><b>{{ sum.month.cached }}</b><small>次</small></dd></div>
          </dl>
          <p>{{ usage.loggedIn ? '账号合计（含其他设备）' : '只统计这台电脑' }}。{{ note }}。</p>
        </template>
        <p v-else>登录 KLIPMILL 账号后可读取 1688、抖音电商、TikTok Shop 数据（按次扣点）；飞书表格和 Excel 不花钱。</p>
      </div>
    </template>
  </div>
</template>
