<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { ut } from '@/lib/uiText'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { ArrowLeft, Ellipsis, Eye, FileText, Loader2, Play, Plus, RefreshCw, Search, Store, Swords, Trash2, X } from 'lucide-vue-next'
import {
  formatBig, isRunActive, parseShopInput, runProgress, SHOP_BATTLE_MAX_SHOPS, SHOP_BATTLE_REGIONS,
  type BattleRun, type BattleShop, type BattleShopCandidate, type FastmossStatus,
} from '../../../../../../shared/shopBattle'
import SourcingStepper, { type SourcingStep } from '../sourcing/SourcingStepper.vue'
import PrConfirmDialog from '../PrConfirmDialog.vue'
import PrPageHead from '../PrPageHead.vue'
import { vFloatMenu } from '../floatMenu'
import { clockOf, groupByDay } from '../productResearchUtils'
import ShopBattleReport from './ShopBattleReport.vue'
import ShopBattleCompare from './ShopBattleCompare.vue'
import ShopBattleDirection, { type DirectionGo } from './ShopBattleDirection.vue'
import { takeBattleIntent } from './battleIntent'
import type { SourcingIntent } from '../sourcing/sourcingIntent'
import '../sourcing/sourcing.css'
import './shop-battle.css'

const emit = defineEmits<{ notify: [text: string, tone: 'info' | 'success' | 'error']; findSource: [keyword: string]; useDirection: [intent: SourcingIntent] }>()
const api = window.api.shopBattle

type Picked = { sellerId: string; name: string; avatar?: string }

const mode = ref<'home' | 'new' | 'run' | 'report'>('home')
const fastmoss = ref<FastmossStatus>({ loggedIn: false, checkedAt: 0 })
const checking = ref(false)
/** FastMoss 登录窗口开着，等用户登录 */
const loggingIn = ref(false)
const region = ref('VN')
const text = ref('')
const searching = ref(false)
const candidates = ref<BattleShopCandidate[]>([])
const picked = ref<Picked[]>([])
const starting = ref(false)
const runs = ref<BattleRun[]>([])
const run = ref<BattleRun | null>(null)
const reportShop = ref<BattleShop | null>(null)
const removing = ref<BattleRun | null>(null)
const busy = ref(false)
let timer: ReturnType<typeof setInterval> | undefined

const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const regionLabel = (value: string) => SHOP_BATTLE_REGIONS.find((item) => item.value === value)?.label || value

const RUN_STATUS: Record<BattleRun['status'], { label: string; tone: string }> = {
  running: { get label() { return ut('k_14cc492cd46c') }, tone: 'blue' },
  comparing: { get label() { return ut('k_a81dc8d987d6') }, tone: 'blue' },
  done: { get label() { return ut('k_e99b48a29bdf') }, tone: 'green' },
  failed: { get label() { return ut('k_3e3c8068bb0e') }, tone: 'red' },
  cancelled: { get label() { return ut('k_a5ffdc95eeb0') }, tone: 'amber' },
  interrupted: { get label() { return ut('k_0d87625992c6') }, tone: 'amber' },
  'need-login': { get label() { return ut('k_fc7cfe9f10a9') }, tone: 'amber' },
  'need-verify': { get label() { return ut('k_ea325b1e6ead') }, tone: 'amber' },
}

// ===== 拆解记录：状态筛选 + 搜索 =====
type Stage = 'running' | 'stopped' | 'done'
const STAGES: Array<{ key: Stage; label: string }> = [
  { key: 'running', get label() { return ut('k_b6c192c00ae5') } },
  { key: 'stopped', get label() { return ut('k_a469eaa47a4e') } },
  { key: 'done', get label() { return ut('k_e99b48a29bdf') } },
]
const stageOf = (item: BattleRun): Stage => (isRunActive(item) ? 'running' : item.status === 'done' ? 'done' : 'stopped')
const stage = ref<Stage | 'all'>('all')
const keyword = ref('')
const menuId = ref('')
const stageCount = (key: Stage) => runs.value.filter((item) => stageOf(item) === key).length
const stages = computed(() => STAGES.filter((item) => stageCount(item.key) || stage.value === item.key))
const groups = computed(() => {
  const words = keyword.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return groupByDay(runs.value.filter((item) => {
    if (stage.value !== 'all' && stageOf(item) !== stage.value) return false
    const text = `${item.title} ${item.shops.map((shop) => shop.name).join(' ')}`.toLowerCase()
    return words.every((word) => text.includes(word))
  }))
})
const avatars = (item: BattleRun) => item.shops.map((shop) => shop.dashboard?.avatar || shop.avatar || '').filter(Boolean).slice(0, 4)
const brokenImages = ref<string[]>([])
/** 列表上的「继续」：打开这次拆解并接着跑；要登录 / 验证的先打开，让用户看到该点哪里 */
async function continueRun(item: BattleRun) {
  openRun(item)
  if (item.status !== 'need-login' && item.status !== 'need-verify') await resume()
}
function resetFilters() {
  stage.value = 'all'
  keyword.value = ''
}

async function refreshLogin(force = false) {
  checking.value = true
  try {
    const current = await api.status()
    fastmoss.value = force || !current.checkedAt ? await api.checkLogin() : current
  } catch (error) {
    emit('notify', message(error), 'error')
  } finally {
    checking.value = false
  }
}

async function login() {
  emit('notify', ut('k_c53602d7ef6f'), 'info')
  checking.value = true
  loggingIn.value = true
  try {
    fastmoss.value = await api.openLogin()
    emit('notify', fastmoss.value.loggedIn ? ut('k_46619ada8c88') : ut('k_3534651791ba'), fastmoss.value.loggedIn ? 'success' : 'error')
  } catch (error) {
    emit('notify', message(error), 'error')
  } finally {
    checking.value = false
    loggingIn.value = false
  }
}

function addPicked(item: Picked) {
  if (picked.value.some((shop) => shop.sellerId === item.sellerId)) return
  if (picked.value.length >= SHOP_BATTLE_MAX_SHOPS) {
    emit('notify', ut('k_2017bd4b3388', [SHOP_BATTLE_MAX_SHOPS]), 'error')
    return
  }
  picked.value.push(item)
}

async function findShops() {
  const lines = text.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (!lines.length) return
  candidates.value = []
  const names: string[] = []
  for (const line of lines) {
    const parsed = parseShopInput(line)
    if (parsed.sellerId) addPicked({ sellerId: parsed.sellerId, name: `店铺 ${parsed.sellerId.slice(-6)}` })
    else if (parsed.shareUrl) {
      // TikTok 分享短链接：让主进程跟一次跳转，查出是哪家店
      searching.value = true
      try {
        const [shop] = await api.searchShops({ text: parsed.shareUrl, region: region.value })
        if (shop) addPicked({ sellerId: shop.sellerId, name: shop.name || `店铺 ${shop.sellerId.slice(-6)}` })
      } catch (error) {
        emit('notify', message(error), 'error')
      } finally {
        searching.value = false
      }
    } else if (parsed.words) names.push(parsed.words)
    else emit('notify', ut('k_6c1fcb3a8322', [line.slice(0, 40)]), 'error')
  }
  text.value = names.join('\n')
  if (!names.length) return
  if (!fastmoss.value.loggedIn) {
    emit('notify', ut('k_5f367fc2932d'), 'error')
    return
  }
  searching.value = true
  try {
    const found = await api.searchShops({ text: names[0], region: region.value })
    candidates.value = found
    if (!found.length) emit('notify', ut('k_cdbf79565e98', [names[0]]), 'error')
  } catch (error) {
    emit('notify', message(error), 'error')
  } finally {
    searching.value = false
  }
}

function choose(item: BattleShopCandidate) {
  addPicked({ sellerId: item.sellerId, name: item.name, avatar: item.avatar })
  candidates.value = []
  text.value = text.value.split(/\r?\n/).slice(1).join('\n')
  if (text.value.trim()) void findShops()
}

async function loadRuns() {
  runs.value = await api.listRuns()
}

function stopPolling() {
  if (timer) clearInterval(timer)
  timer = undefined
}

async function poll() {
  if (!run.value) return
  try {
    run.value = await api.getRun(run.value.id)
    if (!isRunActive(run.value)) stopPolling()
  } catch {
    stopPolling()
  }
}

function openRun(item: BattleRun) {
  if (run.value?.id !== item.id) void loadSourcingCount(item.id)
  run.value = item
  mode.value = 'run'
  stopPolling()
  if (isRunActive(item)) timer = setInterval(() => void poll(), 1500)
}

/** 从这次分析带去挑货源的次数（第 5 步用） */
const sourcingCount = ref(0)
async function loadSourcingCount(runId: string) {
  sourcingCount.value = 0
  if (!window.api.sourcingPick) return
  try {
    sourcingCount.value = (await window.api.sourcingPick.listRuns()).filter((item) => item.origin?.runId === runId).length
  } catch {
    sourcingCount.value = 0
  }
}

/** 选好方向：带着画像去挑货源 */
function goSourcing(payload: DirectionGo) {
  if (!run.value) return
  emit('useDirection', {
    keyword: payload.draft.source === '1688search' ? payload.draft.keyword : '',
    at: Date.now(),
    kind: payload.draft.source,
    profileId: payload.profileId,
    origin: { kind: 'shopBattle', runId: run.value.id, directionId: payload.direction.id, label: ut('k_155e1a6ee95a', [run.value.title, payload.direction.id, payload.direction.title]) },
  })
}

function scrollToDirection() {
  void nextTick(() => document.getElementById('sb-direction')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}

async function start() {
  if (!picked.value.length) return
  if (!fastmoss.value.loggedIn) {
    emit('notify', ut('k_03de4b507928'), 'error')
    return
  }
  starting.value = true
  try {
    const created = await api.start({ region: region.value, shops: picked.value.map((shop) => ({ ...shop })) })
    picked.value = []
    candidates.value = []
    text.value = ''
    openRun(created)
  } catch (error) {
    emit('notify', message(error), 'error')
  } finally {
    starting.value = false
  }
}

async function act(task: () => Promise<BattleRun | boolean>) {
  if (!run.value) return
  busy.value = true
  try {
    const result = await task()
    openRun(typeof result === 'boolean' ? await api.getRun(run.value.id) : result)
  } catch (error) {
    emit('notify', message(error), 'error')
  } finally {
    busy.value = false
  }
}

const resume = () => act(() => api.resume(run.value!.id))
const cancel = () => act(() => api.cancel(run.value!.id))
const retryShop = (shop: BattleShop) => act(() => api.retryShop(run.value!.id, shop.sellerId))

/** 登录失效或要求验证：打开 FastMoss 窗口，用户处理完关掉后自动接着跑 */
async function fixAccess() {
  if (!run.value) return
  const needVerify = run.value.status === 'need-verify'
  const waiting = run.value.shops.find((shop) => shop.status !== 'done')
  emit('notify', needVerify ? ut('k_529675e60f50') : ut('k_5e4f3cca4b34'), 'info')
  busy.value = true
  try {
    fastmoss.value = needVerify && waiting ? await api.openShopPage(waiting.sellerId) : await api.openLogin()
  } catch (error) {
    emit('notify', message(error), 'error')
  } finally {
    busy.value = false
  }
  if (fastmoss.value.loggedIn) await resume()
}

async function back() {
  stopPolling()
  run.value = null
  reportShop.value = null
  mode.value = 'home'
  await loadRuns()
}

function openReport(shop: BattleShop) {
  reportShop.value = shop
  mode.value = 'report'
}

async function confirmRemove() {
  if (!removing.value) return
  busy.value = true
  try {
    await api.removeRun(removing.value.id)
    removing.value = null
    await loadRuns()
  } finally {
    busy.value = false
  }
}

const steps = computed<SourcingStep[]>(() => {
  const current = run.value
  if (!current) return []
  const { done, total } = runProgress(current)
  const active = isRunActive(current)
  const stuck = !active && current.status !== 'done'
  const captureDone = done === total || current.status === 'comparing' || (current.status === 'done' && done > 0)
  return [
    { title: ut('k_4cce03260ffb'), detail: ut('k_0e5a306320f2', [total, regionLabel(current.region)]), state: 'done' },
    {
      title: ut('k_db2fbf42af7b'),
      detail: ut('k_3c86719abd5c', [done, total]),
      state: captureDone ? 'done' : stuck ? 'error' : 'running',
      progress: total ? Math.round((done / total) * 100) : 0,
    },
    {
      title: ut('k_ef765015feb4'),
      detail: current.compare ? ut('k_1f12085fc5c2') : total < 2 ? ut('k_7c6cc523946b') : current.status === 'comparing' ? ut('k_673d8bab9b2f') : ut('k_67fd8a2e1aab'),
      state: current.compare ? 'done' : current.status === 'comparing' ? 'running' : 'todo',
    },
    {
      title: ut('k_c8aa9420b232'),
      detail: current.direction?.chosen ? ut('k_0db9ff0a463f', [current.direction.chosen.directionId]) : current.direction ? ut('k_db886301733a') : current.directionError ? ut('k_e63ce5751228') : active && current.stageText.includes('方向') ? ut('k_1a16af9cbccd') : ut('k_e5ffdb21f880'),
      state: current.direction?.chosen ? 'done' : current.direction ? 'active' : current.directionError ? 'error' : active && current.stageText.includes('方向') ? 'running' : 'todo',
    },
    {
      title: ut('k_c6e5e98fd5a6'),
      detail: sourcingCount.value ? ut('k_bb41127d2b8e', [sourcingCount.value]) : ut('k_449136fc7c01'),
      state: sourcingCount.value ? 'done' : current.direction?.chosen ? 'active' : 'todo',
    },
  ]
})

const doneShops = computed(() => (run.value?.shops || []).filter((shop) => shop.status === 'done' && shop.report))
/** 两家都写完时对比页顶部是 VS 头，店铺表就不再单独列 */
const showVs = computed(() => doneShops.value.length === 2 && run.value?.shops.length === 2)

/** 取数分三段：店铺各板块、历史走势、逐个爆款；之后 AI 写报告 */
function shopProgress(shop: BattleShop) {
  if (shop.status === 'done') return 100
  if (shop.status === 'writing') return shop.stageText.includes('总结') ? 92 : 78
  if (shop.status !== 'capturing') return 0
  const product = shop.stageText.match(/第 (\d+) \/ (\d+) 个爆款/)
  if (product) return 35 + Math.round((Number(product[1]) / Number(product[2])) * 35)
  return shop.stageText.includes('走势') ? 25 : shop.stageText.includes('打开') ? 4 : 12
}

onMounted(async () => {
  void refreshLogin()
  await loadRuns()
  if (!runs.value.length) mode.value = 'new'
  // 从挑货源页「回到竞店分析」过来
  const intent = takeBattleIntent()
  const target = intent && runs.value.find((item) => item.id === intent.runId)
  if (target) {
    openRun(target)
    scrollToDirection()
  }
})
onBeforeUnmount(stopPolling)
</script>

<template>
  <div class="sp sb" data-testid="sb-panel">
    <!-- ===== 拆解记录 ===== -->
    <section v-if="mode === 'home'" class="sp-card">
      <PrPageHead :icon="Swords" :title="ut('k_a3ea9fde49b2')" :desc="ut('k_712889ac3eda')" tone="blue">
        <button class="pr-statebtn" :disabled="checking" data-testid="sb-login" @click="fastmoss.loggedIn ? refreshLogin(true) : login()">
          <Loader2 v-if="checking" :size="13" class="prd-spin" /><span v-else class="pr-dot" :class="{ 'is-on': fastmoss.loggedIn }" />
          {{ loggingIn ? ut('k_c41ac94c5384') : checking ? ut('k_8872ba182f90') : fastmoss.loggedIn ? ut('k_46619ada8c88') : ut('k_d7489acaf72b') }}
        </button>
        <button class="prd-btn prd-btn--primary" data-testid="sb-new" @click="mode = 'new'"><Plus :size="15" />{{ ut('k_da921259b512') }}</button>
      </PrPageHead>
      <div v-if="!runs.length" class="spr-empty">{{ ut('k_e01e22c5350e') }}</div>
      <template v-else>
        <div class="spr-tools">
          <button class="sp-chip" :class="{ 'is-on': stage === 'all' }" @click="stage = 'all'">{{ ut('k_fc009286438c', [runs.length]) }}</button>
          <button v-for="item in stages" :key="item.key" class="sp-chip" :class="{ 'is-on': stage === item.key }" @click="stage = item.key">{{ item.label }} {{ stageCount(item.key) }}</button>
          <div class="sp-bar__r">
            <label class="prd-search"><Search :size="14" /><input v-model="keyword" class="prd-input prd-input--sm spr-search" :placeholder="ut('k_4dcc895dfe50')" :aria-label="ut('k_d96f8674d650')" data-testid="sb-run-search" /></label>
          </div>
        </div>
        <div v-if="!groups.length" class="spr-empty">{{ ut('k_1911830559dd') }} <button class="prd-btn prd-btn--soft prd-btn--sm" @click="resetFilters">{{ ut('k_9fb7cd7753af') }}</button></div>
        <div v-for="group in groups" :key="group.day" class="spr-group">
          <h4>{{ group.day }}</h4>
          <div v-for="item in group.items" :key="item.id" class="spr-run" data-testid="sb-run" @click="openRun(item)">
            <div class="spr-thumbs">
              <img v-for="src in avatars(item).filter((url) => !brokenImages.includes(url))" :key="src" :src="src" alt="" loading="lazy" referrerpolicy="no-referrer" @error="brokenImages.push(src)" />
              <span v-if="avatars(item).every((url) => brokenImages.includes(url))" class="spr-thumbs__none"><Store :size="18" /></span>
            </div>
            <div class="spr-name">
              <b><button :title="item.title" @click.stop="openRun(item)">{{ item.title }}</button></b>
              <small><span>{{ ut('k_103864f96ee9', [regionLabel(item.region), item.shops.length]) }}</span></small>
            </div>
            <div class="spr-result">
              <b :class="`is-${RUN_STATUS[item.status].tone}`"><Loader2 v-if="isRunActive(item)" :size="13" class="prd-spin" /><span>{{ RUN_STATUS[item.status].label }}</span></b>
              <small :title="item.stageText">{{ ut('k_8bfc3310f5ca', [runProgress(item).done, item.shops.length, item.status === 'done' || !item.stageText ? '' : ` · ${item.stageText}`]) }}</small>
              <div v-if="isRunActive(item)" class="spr-progress"><i :style="{ width: `${(runProgress(item).done / item.shops.length) * 100}%` }" /></div>
            </div>
            <div class="spr-when"><span>{{ clockOf(item.createdAt) }}</span><small v-if="item.direction?.chosen">{{ ut('k_acb2e5a6bb38') }}</small></div>
            <div class="spr-acts" @click.stop>
              <button v-if="stageOf(item) === 'stopped'" class="prd-btn prd-btn--soft prd-btn--sm" data-testid="sb-run-continue" v-need="['research', 'spendPoints']" @click="continueRun(item)"><Play :size="13" />{{ ut('k_7b6885cb36ec') }}</button>
              <button v-else class="prd-btn prd-btn--outline prd-btn--sm" @click="openRun(item)"><Eye :size="13" />{{ stageOf(item) === 'done' ? ut('k_51598a802153') : ut('k_98f1e74d6d70') }}</button>
              <div class="prd-menu-wrap">
                <button class="prd-icon-btn" :title="ut('k_9b0c6c7858bf')" :aria-label="ut('k_9b0c6c7858bf')" @click="menuId = menuId === item.id ? '' : item.id"><Ellipsis :size="16" /></button>
                <template v-if="menuId === item.id">
                  <div class="spr-mask" @click="menuId = ''" />
                  <div v-float-menu class="prd-menu"><button class="danger" @click="menuId = ''; removing = item"><Trash2 :size="14" />{{ ut('k_3755f56f2f83') }}</button></div>
                </template>
              </div>
            </div>
          </div>
        </div>
      </template>
    </section>

    <!-- ===== 新建拆解：加店铺 ===== -->
    <template v-else-if="mode === 'new'">
      <div class="sp-bar">
        <button v-if="runs.length" class="prd-btn prd-btn--ghost prd-btn--sm" @click="back"><ArrowLeft :size="14" />{{ ut('k_95d8e8557794') }}</button>
        <div>
          <b style="font-size: 15px">{{ ut('k_da921259b512') }}</b>
          <div class="sp-muted">{{ ut('k_f76d903d7b85') }}</div>
        </div>
        <div class="sp-bar__r">
          <button class="pr-statebtn" :disabled="checking" data-testid="sb-login" @click="fastmoss.loggedIn ? refreshLogin(true) : login()">
            <Loader2 v-if="checking" :size="13" class="prd-spin" /><span v-else class="pr-dot" :class="{ 'is-on': fastmoss.loggedIn }" />
            {{ loggingIn ? ut('k_c41ac94c5384') : checking ? ut('k_8872ba182f90') : fastmoss.loggedIn ? ut('k_46619ada8c88') : ut('k_d7489acaf72b') }}
          </button>
        </div>
      </div>

      <section class="sp-card">
        <header class="sp-card__head"><span class="sp-card__icon"><Store :size="15" /></span><h3>{{ ut('k_3785aaa0034d') }}</h3><span class="sp-muted">{{ ut('k_ae2396ed0ec0', [SHOP_BATTLE_MAX_SHOPS]) }}</span></header>
        <div class="sp-card__body">
          <div class="sb-add">
            <textarea v-model="text" class="prd-textarea sb-add__input" rows="2" :placeholder="ut('k_47e17f10037b')" data-testid="sb-input" @keydown.ctrl.enter="findShops" />
            <select v-model="region" class="prd-select sb-add__region">
              <option v-for="item in SHOP_BATTLE_REGIONS" :key="item.value" :value="item.value">{{ item.label }}</option>
            </select>
            <button class="prd-btn" :disabled="searching || !text.trim()" data-testid="sb-find" @click="findShops">
              <Loader2 v-if="searching" :size="14" class="prd-spin" /><Search v-else :size="14" />{{ searching ? ut('k_869da583f988') : ut('k_29e3ca2bcf75') }}
            </button>
          </div>

          <div v-if="candidates.length" class="sb-cands">
            <div class="sp-muted">{{ ut('k_a876a45c19a4') }}</div>
            <button v-for="item in candidates" :key="item.sellerId" class="sb-cand" data-testid="sb-cand" @click="choose(item)">
              <img v-if="item.avatar" :src="item.avatar" alt="" referrerpolicy="no-referrer" /><span v-else class="sb-cand__ph"><Store :size="15" /></span>
              <span class="sb-cand__name"><b>{{ item.name }}</b><small>{{ ut('k_d02beaab19c9', [item.category || ut('k_b28f13ea3e5c'), item.rating || '—']) }}</small></span>
              <span class="sb-cand__num"><b>{{ formatBig(item.soldCount) }}</b><small>{{ ut('k_d92cb3baea86') }}</small></span>
              <span class="sb-cand__num"><b>{{ formatBig(item.saleAmount, item.currency) }}</b><small>{{ ut('k_3e88fe6be8c4') }}</small></span>
              <Plus :size="15" />
            </button>
          </div>

          <div v-if="picked.length" class="sb-picked">
            <span v-for="shop in picked" :key="shop.sellerId" class="sb-picked__item">
              <Store :size="13" />{{ shop.name }}
              <button :title="ut('k_2f752c005ec5')" @click="picked = picked.filter((item) => item.sellerId !== shop.sellerId)"><X :size="12" /></button>
            </span>
          </div>
        </div>
        <footer class="sp-card__foot">
          <span class="sp-muted">{{ ut('k_2c785f02f1bb') }}</span>
          <button class="prd-btn prd-btn--primary" style="margin-left: auto" :disabled="starting || !picked.length" data-testid="sb-start" v-need="['research', 'spendPoints']" @click="start">
            <Loader2 v-if="starting" :size="14" class="prd-spin" /><Swords v-else :size="14" />{{ ut('k_93cb7f709a2c', [picked.length ? ut('k_af0080313180', [picked.length]) : '']) }}
          </button>
        </footer>
      </section>
    </template>

    <!-- ===== 一次分析：进度 + 对比 ===== -->
    <template v-else-if="mode === 'run' && run">
      <div class="sp-bar">
        <button class="prd-btn prd-btn--ghost prd-btn--sm" @click="back"><ArrowLeft :size="14" />{{ ut('k_95d8e8557794') }}</button>
        <div style="min-width: 0"><b style="font-size: 15px">{{ run.title }}</b><div class="sp-muted">{{ run.stageText }}</div></div>
        <div class="sp-bar__r">
          <button v-if="run.status === 'need-login' || run.status === 'need-verify'" class="prd-btn prd-btn--primary" :disabled="busy" data-testid="sb-fix" @click="fixAccess">
            {{ run.status === 'need-verify' ? ut('k_26a3ed701c58') : ut('k_ee1f3bd13905') }}
          </button>
          <button v-else-if="isRunActive(run)" class="prd-btn" :disabled="busy" data-testid="sb-cancel" @click="cancel">{{ ut('k_4d0b4688c787') }}</button>
          <!-- 有的店没分析成功时，整次分析算「完成」了也要能接着跑：读到的数据和写好的章节都留着，只补没做完的 -->
          <button v-else-if="run.status !== 'done' || run.shops.some((shop) => shop.status !== 'done')" class="prd-btn prd-btn--primary" :disabled="busy" data-testid="sb-resume" v-need="['research', 'spendPoints']" @click="resume"><RefreshCw :size="14" />{{ ut('k_1fc1afc5c55e') }}</button>
        </div>
      </div>

      <SourcingStepper :steps="steps" />

      <div v-if="!showVs" class="sbr">
        <div class="sbr-card">
          <div class="sbr-card__head"><h3>{{ ut('k_9cc5f86504f2') }}</h3><small class="sp-muted">{{ ut('k_0e5a306320f2', [run.shops.length, regionLabel(run.region)]) }}</small></div>
          <table class="sbr-table sbc-shoptable" data-testid="sb-shops">
            <thead><tr><th>{{ ut('k_9cc5f86504f2') }}</th><th class="num">{{ ut('k_d92cb3baea86') }}</th><th class="num">{{ ut('k_3e88fe6be8c4') }}</th><th>{{ ut('k_62e951a692ff') }}</th><th style="width: 170px" /></tr></thead>
            <tbody>
              <tr v-for="shop in run.shops" :key="shop.sellerId">
                <td>
                  <div class="sbc-shoprow">
                    <img v-if="shop.dashboard?.avatar || shop.avatar" :src="shop.dashboard?.avatar || shop.avatar" alt="" referrerpolicy="no-referrer" />
                    <i v-else class="sbc-shop__ph"><Store :size="16" /></i>
                    <span><b>{{ shop.name }}</b><small v-if="shop.facts">{{ ut('k_a83ac0f2e665', [shop.facts.category, shop.facts.productCount, shop.facts.rating || '—']) }}</small></span>
                  </div>
                </td>
                <td class="num"><b>{{ shop.facts ? formatBig(shop.facts.soldCount) : '—' }}</b></td>
                <td class="num"><b>{{ shop.facts ? formatBig(shop.facts.saleAmount, shop.facts.currency) : '—' }}</b></td>
                <td class="sbc-state">
                  <span v-if="shop.status === 'done'" class="prd-pill prd-pill--green">{{ ut('k_e99b48a29bdf') }}</span>
                  <template v-else>
                    <span :class="{ 'sb-err': shop.status === 'failed' }">{{ shop.error || shop.stageText }}</span>
                    <div v-if="shop.status !== 'failed'" class="sb-shopbar"><i :style="{ width: `${shopProgress(shop)}%` }" /></div>
                  </template>
                  <div v-if="shop.missing.length" class="sb-miss">{{ ut('k_0163d2a32093', [shop.missing.join('、')]) }}</div>
                </td>
                <td class="sbc-ops">
                  <button v-if="shop.report" class="prd-btn prd-btn--soft prd-btn--sm" data-testid="sb-open-report" @click="openReport(shop)"><FileText :size="13" />{{ ut('k_1f4232b36075') }}</button>
                  <button v-if="!isRunActive(run) && (shop.status === 'failed' || shop.report)" class="prd-btn prd-btn--ghost prd-btn--sm" :disabled="busy" v-need="['research', 'spendPoints']" @click="retryShop(shop)">{{ ut('k_d9fa036373e2') }}</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <ShopBattleCompare
        v-if="doneShops.length >= 2"
        :shops="doneShops"
        :compare="run.compare"
        :can-retry="!isRunActive(run)"
        :busy="busy"
        @open="openReport"
        @retry="retryShop"
        @find-source="(keyword) => emit('findSource', keyword)"
      />

      <ShopBattleDirection
        v-if="doneShops.length && !isRunActive(run)"
        :key="run.id"
        :run="run"
        @notify="(text, tone) => emit('notify', text, tone)"
        @updated="(next) => (run = next)"
        @go="goSourcing"
      />
    </template>

    <!-- ===== 单店报告 ===== -->
    <ShopBattleReport v-else-if="mode === 'report' && reportShop?.report" :shop="reportShop" :region-label="regionLabel(reportShop.region)" @back="mode = 'run'" />

    <PrConfirmDialog
      :open="!!removing"
      :title="ut('k_328627f4b11e')"
      :message="ut('k_892a3ef8e43a', [removing?.title || ''])"
      :confirm-text="ut('k_3755f56f2f83')"
      :busy="busy"
      @close="removing = null"
      @confirm="confirmRemove"
    />
  </div>
</template>
