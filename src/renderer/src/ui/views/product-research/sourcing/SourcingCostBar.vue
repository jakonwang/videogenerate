<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, ref, watch } from 'vue'
import { useVisiblePolling } from '@/composables/useVisiblePolling'
import { ChevronDown, Database } from 'lucide-vue-next'
import { vFloatMenu } from '../floatMenu'

/** 电商数据费用：平时只是一个小按钮（本月花了多少），点开看今天、次数、扣点、缓存和单价 */
const props = withDefaults(defineProps<{ tick: number; title?: string; note?: string }>(), { get title() { return ut('k_bbbad7e8f9f5') }, get note() { return ut('k_192d09d0175a') } })

type Usage = Awaited<ReturnType<typeof window.api.sourcingPick.dataUsage>>
const usage = ref<Usage | null>(null)
const open = ref(false)
const sum = computed(() => usage.value && (usage.value.account || usage.value.local))
/** 连着几次费用没变 */
const still = ref(0)

const yuan = (fen: number) => `¥${(fen / 100).toFixed(2)}`

async function load() {
  try {
    // 网页版没有挑货源，竞品雷达那边用 contentHub.dataUsage（账号合计）
    const api = window.api as unknown as { sourcingPick?: { dataUsage: () => Promise<Usage> }; contentHub?: { dataUsage?: () => Promise<Usage> } }
    const load = api.sourcingPick?.dataUsage ?? api.contentHub?.dataUsage
    if (!load) return
    const next = await load()
    still.value = JSON.stringify(next) === JSON.stringify(usage.value) ? still.value + 1 : 0
    usage.value = next
  } catch {
    /* 拿不到就不显示 */
  }
}

// 刚花过钱：马上读，接着刷勤一点
watch(() => props.tick, () => { still.value = 0; void load() })
// 费用还在变才 10 秒一次；连着 3 次没变就 30 秒一次
useVisiblePolling(load, { immediate: true, interval: () => (still.value < 3 ? 10_000 : 30_000) })
</script>

<template>
  <div v-if="usage && sum" class="sp-fee">
    <button type="button" class="sp-fee__btn" :aria-expanded="open" data-testid="sp-costbar" @click="open = !open">
      <Database :size="13" />{{ title }}<template v-if="usage.ready">{{ ut('k_389f0007de41') }} <b>{{ yuan(sum.month.fen) }}</b></template><ChevronDown :size="13" />
    </button>
    <template v-if="open">
      <div class="sp-fee__mask" @click="open = false" />
      <div v-float-menu class="sp-fee__pop" data-testid="sp-cost-pop">
        <template v-if="usage.ready">
          <dl>
            <div><dt>{{ ut('k_17e83cc25e22') }}</dt><dd><b data-testid="sp-cost-today">{{ yuan(sum.today.fen) }}</b><small>{{ ut('k_907eae5a8074', [sum.today.calls]) }}</small></dd></div>
            <div><dt>{{ ut('k_389f0007de41') }}</dt><dd><b>{{ yuan(sum.month.fen) }}</b><small>{{ ut('k_907eae5a8074', [sum.month.calls]) }}</small></dd></div>
            <div v-if="sum.month.points"><dt>{{ ut('k_54e0a3dea76b') }}</dt><dd><b>{{ sum.month.points }}</b><small>{{ ut('k_1d59ea7cbbee') }}</small></dd></div>
            <div v-if="sum.month.cached"><dt>{{ ut('k_34dcc2b8614b') }}</dt><dd><b>{{ sum.month.cached }}</b><small>{{ ut('k_5e5b8169eee6') }}</small></dd></div>
          </dl>
          <p>{{ usage.loggedIn ? ut('k_237f6adfd2de') : ut('k_ecfb0aabac6f') }}。{{ note }}。</p>
        </template>
        <p v-else>{{ ut('k_69a7c830c1b3') }}</p>
      </div>
    </template>
  </div>
</template>
