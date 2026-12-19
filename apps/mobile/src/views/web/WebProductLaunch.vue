<script setup lang="ts">
/**
 * 商品管理（网页版）：就是电脑端的商品管理页面。
 * - 电脑在线：完整功能（店铺商品、商品分析、上新、批量做图、发布计划、记录），店铺相关操作实时交给电脑执行。
 * - 电脑不在线 / 电脑软件太旧：只有服务器上能跑的上新（白底图 → 出图、文案、视频）和记录。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { LoaderCircle, Monitor, RefreshCw } from 'lucide-vue-next'
import DesktopPage from '@/components/web/DesktopPage.vue'
import { desktopRelayOnline, refreshDesktopRelayStatus } from '@/lib/desktopRelay'
import { productManageSupport } from '@/lib/desktopApi/productManage'

const load = () => import('@desktop-views/ProductLaunchView.vue')
const fullApi = () => import('@/lib/desktopApi/productManage')
const serverApi = () => import('@/lib/desktopApi/productLaunch')

/** 打开页面时定下来，中途不自动换：正在填的表单不会丢 */
const mode = ref<'full' | 'server' | null>(null)
const state = ref<'ok' | 'offline' | 'outdated'>('ok')
const checking = ref(false)
let timer: ReturnType<typeof setInterval> | undefined
let alive = true

async function check() {
  checking.value = true
  try {
    const next = (await refreshDesktopRelayStatus()) ? await productManageSupport() : 'offline'
    if (!alive) return
    state.value = next
    mode.value ??= next === 'ok' ? 'full' : 'server'
  } finally {
    checking.value = false
  }
}
onMounted(() => {
  void check()
  timer = setInterval(() => {
    // 完整页面只看电脑还在不在；店铺接口不用反复试
    if (mode.value === 'full') void refreshDesktopRelayStatus()
    else if (!checking.value) void check()
  }, 30_000)
})
onBeforeUnmount(() => {
  alive = false
  clearInterval(timer)
})
</script>

<template>
  <div class="wpl">
    <div v-if="mode === 'full' && desktopRelayOnline === false" class="vg-scope wpl__bar">
      <div class="vg-notice vg-notice--warning"><Monitor :size="15" /><span>电脑端刚刚断开：店铺商品的操作要等电脑重新上线才能执行。</span></div>
    </div>
    <div v-else-if="mode === 'server'" class="vg-scope wpl__bar">
      <div class="vg-notice" :class="state === 'ok' ? 'vg-notice--accent' : 'vg-notice--warning'" data-testid="goods-desktop-state">
        <Monitor :size="15" />
        <span v-if="state === 'ok'"><strong>电脑已上线。</strong>可以打开完整的商品管理了，正在填的内容会清空。</span>
        <span v-else-if="state === 'outdated'"><strong>电脑上的 KLIPMILL 要更新。</strong>更新到 5.0.264 或更新的版本后，这里能管理店铺商品、批量做图和发布。现在可以先用下面的上新。</span>
        <span v-else><strong>电脑端不在线。</strong>店铺商品、批量做图和发布要用电脑上登录的店铺：打开电脑上的 KLIPMILL（登录同一账号）就能用。现在可以先用下面的上新。</span>
        <button v-if="state === 'ok'" type="button" class="vg-btn vg-btn--sm" @click="mode = 'full'">打开完整页面</button>
        <button v-else type="button" class="vg-btn vg-btn--sm" :disabled="checking" @click="check"><RefreshCw :size="14" :class="{ 'vg-spin': checking }" /> 重新检测</button>
      </div>
    </div>
    <div v-if="!mode" class="vg-scope wpl__wait"><LoaderCircle :size="22" class="vg-spin" /> 正在连接电脑端…</div>
    <div v-else class="wpl__page"><DesktopPage :key="mode" :load="load" :api="mode === 'full' ? fullApi : serverApi" /></div>
  </div>
</template>

<style scoped>
/* 店铺商品的列表自己滚：要有确定的高度（工作区外层没有高度，直接按窗口减标题栏算） */
.wpl { display: flex; flex-direction: column; height: calc(100dvh - var(--app-titlebar-height, 44px)); }
.wpl__bar { flex: none; padding: 16px var(--km-gutter) 0; }
.wpl__bar .vg-notice { display: flex; align-items: center; gap: 10px; }
.wpl__bar .vg-notice span { flex: 1; line-height: 1.6; }
.wpl__page { flex: 1; min-height: 0; }
.wpl__wait { display: flex; align-items: center; justify-content: center; gap: 10px; min-height: 60vh; color: var(--theme-text-muted); }
</style>
