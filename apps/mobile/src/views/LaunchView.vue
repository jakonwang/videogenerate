<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Check, ImagePlus, LoaderCircle, MousePointerClick, Pause, Play, Plus, TriangleAlert, X, Zap } from 'lucide-vue-next'
import PageHeader from '@/components/PageHeader.vue'
import SourcePicker, { type Source } from '@/components/SourcePicker.vue'
import CloudImage from '@/components/CloudImage.vue'
import { engineImage, launchApi, launchImageRef, type LaunchJobView } from '@/lib/launch'
import { errorMessage } from '@/lib/session'
import { toast } from '@/lib/toast'
import { LAUNCH_MARKETS, LAUNCH_MAX_VIDEOS, defaultLaunchPick, itemStatus, launchPickPool, type LaunchItem, type LaunchMarket } from '@shared/productLaunch'
import { launchPlanSummary, type LaunchPublishPlan } from '@shared/productLaunchPublish'

/**
 * 手机上的一键上新，三块：
 * - 新建：选几张商品图、国家、要做什么（含详情长图、先让我挑），在服务器上跑；手机上只能先存草稿（自动发在电脑端设置）
 * - 进度：出完图停下来等挑的，在这里点图挑；视频做到哪、长图做好了能看
 * - 发布计划：电脑上自动发的排队情况，能全部暂停、恢复被停的号（要电脑开着）
 */
const route = useRoute()
const router = useRouter()
type Tab = 'new' | 'jobs' | 'plan'
const tab = ref<Tab>((['new', 'jobs', 'plan'] as const).find((key) => key === route.query.tab) || 'new')
watch(tab, (next) => router.replace({ query: { ...route.query, tab: next } }))

const MARKET_NAME: Record<LaunchMarket, string> = { VN: '越南', TH: '泰国', ID: '印尼', MY: '马来', PH: '菲律宾', US: '美国' }
const STAGE_NAME: Record<string, string> = { product: '建档', images: '商品图', pick: '挑图', copy: '标题详情', detail: '详情长图', videos: '视频', review: '审核', publish: '发布' }

/* ---------------- 新建 ---------------- */
type Pick = { fileId: string; name: string }
const picks = ref<Pick[]>([])
const source = ref<Source | null>(null)
const markets = ref<LaunchMarket[]>(['VN'])
const doImages = ref(true)
const doDetail = ref(true)
const doCopy = ref(true)
const doVideos = ref(true)
const videoCount = ref(3)
const pickFirst = ref(false)
const creating = ref(false)

watch(source, (next) => {
  if (!next) return
  if (picks.value.length >= 20) toast('一次最多 20 个商品')
  else if (!picks.value.some((item) => item.fileId === next.fileId)) picks.value.push({ fileId: next.fileId, name: next.product?.name || '' })
  source.value = null
})

function toggleMarket(code: LaunchMarket) {
  markets.value = markets.value.includes(code) ? markets.value.filter((item) => item !== code) : [...markets.value, code]
}

async function start() {
  if (!picks.value.length) return toast('先选一张商品图')
  if (doCopy.value && !markets.value.length) return toast('写标题要先选国家')
  creating.value = true
  try {
    await launchApi.create({
      markets: [...markets.value],
      options: { images: doImages.value, copy: doCopy.value, detail: doDetail.value, videos: doVideos.value, videoCount: videoCount.value, videoEngine: 'livePhoto', pickRefs: pickFirst.value },
      publishMode: 'draft',
      items: picks.value.map((item, index) => ({ source: 'upload' as const, imagePath: launchImageRef(item.fileId, `product-${index + 1}.jpg`), name: item.name || `商品 ${index + 1}` })),
    })
    picks.value = []
    toast('已开始，在服务器上跑，关掉 App 也会继续')
    tab.value = 'jobs'
    await loadJobs()
  } catch (error) {
    toast(errorMessage(error))
  } finally {
    creating.value = false
  }
}

/* ---------------- 进度 ---------------- */
const jobs = ref<LaunchJobView[]>([])
const jobsLoaded = ref(false)
const acting = ref(false)
/** 正在挑的：商品 id → 做视频的图（按点的顺序） */
const chosen = ref<Record<string, string[]>>({})
const recent = computed(() => jobs.value.filter((job) => job.status !== 'done' || Date.now() - job.updatedAt < 3 * 86_400_000).slice(0, 10))

async function loadJobs() {
  try {
    jobs.value = await launchApi.list()
  } catch (error) {
    if (!jobsLoaded.value) toast(errorMessage(error))
  } finally {
    jobsLoaded.value = true
  }
}

function choice(job: LaunchJobView, item: LaunchItem) {
  return chosen.value[item.id] ?? defaultLaunchPick(item, job.options.videoCount).video
}
function toggleChoice(job: LaunchJobView, item: LaunchItem, path: string) {
  const list = choice(job, item)
  chosen.value = { ...chosen.value, [item.id]: list.includes(path) ? list.filter((entry) => entry !== path) : [...list, path] }
}
async function confirmPick(job: LaunchJobView, item: LaunchItem, useDefault: boolean) {
  acting.value = true
  try {
    await launchApi.pick({ jobId: job.id, itemId: item.id, ...(useDefault ? {} : { video: choice(job, item) }) })
    toast('好了，接着做')
    await loadJobs()
  } catch (error) {
    toast(errorMessage(error))
  } finally {
    acting.value = false
  }
}
const currentStage = (item: LaunchItem) => (Object.keys(STAGE_NAME) as Array<keyof LaunchItem['stages']>).find((stage) => ['running', 'waiting', 'failed'].includes(item.stages[stage]?.status))
const videoProgress = (item: LaunchItem) => {
  const state = item.stages.videos
  return state?.total ? Math.round(((state.done ?? 0) / state.total) * 100) : 0
}

/* ---------------- 发布计划（电脑） ---------------- */
const plan = ref<LaunchPublishPlan | null>(null)
const planError = ref('')
const planLoading = ref(false)
const summary = computed(() => (plan.value ? launchPlanSummary(plan.value) : null))
const paused = computed(() => plan.value?.accounts.filter((account) => account.settings.paused) || [])
const next = computed(() => (plan.value?.posts || []).filter((post) => ['scheduled', 'product', 'ready'].includes(post.status)).slice(0, 12))
const todayPosted = computed(() => plan.value?.posts.filter((post) => post.status === 'published' && post.scheduleAt && Date.parse(post.scheduleAt) >= (plan.value?.dayStart || 0)).length || 0)
const when = (iso?: string) => {
  if (!iso) return ''
  const at = new Date(iso)
  const day = Math.floor((at.getTime() - (plan.value?.dayStart || 0)) / 86_400_000)
  return `${day === 0 ? '' : day === 1 ? '明天 ' : `${at.getMonth() + 1}-${at.getDate()} `}${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
}

async function loadPlan() {
  planLoading.value = true
  planError.value = ''
  try {
    if (!(await launchApi.desktopOnline())) throw new Error('电脑没开或没登录：发布计划在电脑上排队，打开电脑上的软件后再看')
    plan.value = await launchApi.plan()
  } catch (error) {
    planError.value = errorMessage(error)
  } finally {
    planLoading.value = false
  }
}
async function planAct(work: () => Promise<unknown>, done: string) {
  acting.value = true
  try {
    await work()
    toast(done)
    await loadPlan()
  } catch (error) {
    toast(errorMessage(error))
  } finally {
    acting.value = false
  }
}

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  void loadJobs()
  if (tab.value === 'plan') void loadPlan()
  timer = setInterval(() => {
    if (tab.value === 'jobs' && !acting.value) void loadJobs()
  }, 8000)
})
onUnmounted(() => clearInterval(timer))
watch(tab, (next) => {
  if (next === 'plan' && !plan.value) void loadPlan()
  if (next === 'jobs') void loadJobs()
})
</script>

<template>
  <PageHeader :title="tab === 'plan' ? '发布计划' : tab === 'jobs' ? '上新进度' : '一键上新'" back="/create">
    <template v-if="tab === 'plan' && plan" #actions>
      <button type="button" class="m-btn m-btn--sm lv__pause" :disabled="acting" @click="planAct(() => launchApi.setPaused(!plan!.paused), plan!.paused ? '已恢复' : '已全部暂停')"><Play v-if="plan.paused" :size="14" /><Pause v-else :size="14" />{{ plan.paused ? '全部恢复' : '全部暂停' }}</button>
    </template>
  </PageHeader>
  <main class="m-page m-page--no-tabs lv" data-testid="mobile-launch">
    <div class="lv__tabs" role="tablist">
      <button v-for="item in ([['new', '新建'], ['jobs', '进度'], ['plan', '发布计划']] as const)" :key="item[0]" type="button" role="tab" class="m-chip" :class="{ 'is-active': tab === item[0] }" :aria-selected="tab === item[0]" @click="tab = item[0]">{{ item[1] }}<span v-if="item[0] === 'jobs' && jobs.some((job) => job.status === 'waiting')" class="lv__dot" /></button>
    </div>

    <!-- 新建 -->
    <template v-if="tab === 'new'">
      <section class="m-section">
        <div class="m-section__head"><h2 class="m-section__title"><ImagePlus :size="15" /> 商品图</h2><span class="m-muted small">{{ picks.length }} / 20</span></div>
        <div class="lv__grid">
          <div v-for="(item, index) in picks" :key="item.fileId" class="lv__pic"><CloudImage :file-id="item.fileId" /><button type="button" class="lv__x" aria-label="删除" @click="picks.splice(index, 1)"><X :size="12" /></button></div>
        </div>
        <SourcePicker v-model="source" />
      </section>
      <section class="m-section">
        <div class="m-section__head"><h2 class="m-section__title">卖到哪些国家</h2></div>
        <div class="m-chips"><button v-for="market in LAUNCH_MARKETS" :key="market.code" type="button" class="m-chip" :class="{ 'is-active': markets.includes(market.code) }" @click="toggleMarket(market.code)">{{ MARKET_NAME[market.code] }}</button></div>
      </section>
      <section class="m-section">
        <div class="m-section__head"><h2 class="m-section__title">要做什么</h2></div>
        <div class="m-chips">
          <button type="button" class="m-chip" :class="{ 'is-active': doImages }" @click="doImages = !doImages">商品图</button>
          <button type="button" class="m-chip" :class="{ 'is-active': doDetail && doCopy }" :disabled="!doCopy" @click="doDetail = !doDetail">详情长图</button>
          <button type="button" class="m-chip" :class="{ 'is-active': doCopy }" @click="doCopy = !doCopy">标题详情</button>
          <button type="button" class="m-chip" :class="{ 'is-active': doVideos }" @click="doVideos = !doVideos">视频 {{ videoCount }} 条</button>
        </div>
        <div v-if="doVideos" class="lv__line"><span>每个商品几条视频</span><span class="lv__step"><button type="button" :disabled="videoCount <= 1" @click="videoCount -= 1">−</button><b>{{ videoCount }}</b><button type="button" :disabled="videoCount >= LAUNCH_MAX_VIDEOS" @click="videoCount += 1">+</button></span></div>
        <div class="lv__line"><span><MousePointerClick :size="14" /> 出完图先让我挑</span><button type="button" role="switch" class="vg-switch" :class="{ 'is-on': pickFirst }" :aria-checked="pickFirst" aria-label="出完图先让我挑" :disabled="!doImages" @click="pickFirst = !pickFirst"><span class="vg-switch__track" /></button></div>
      </section>
      <section class="m-section">
        <div class="m-section__head"><h2 class="m-section__title">做好以后</h2></div>
        <div class="m-card m-card--pad lv__mode"><b>先存草稿</b><span class="m-muted small">视频进审核收件箱。审核后自动发、全自动要用电脑上的店铺和发布账号，请在电脑端设置</span></div>
        <button type="button" class="m-btn m-btn--primary m-btn--block lv__start" :disabled="creating || !picks.length" @click="start"><LoaderCircle v-if="creating" :size="18" class="m-spin" /><Zap v-else :size="18" /> 开始上新</button>
        <p class="m-muted small">视频用图生视频出；按实际生成的图片和视频扣点。</p>
      </section>
    </template>

    <!-- 进度 -->
    <template v-else-if="tab === 'jobs'">
      <div v-if="jobsLoaded && !recent.length" class="m-card m-empty"><span class="m-empty__title">还没有上新</span><span class="m-empty__text">在「新建」里选商品图开始</span></div>
      <template v-for="job in recent" :key="job.id">
        <section v-for="item in job.items" :key="item.id" class="m-section m-card m-card--pad lv__item">
          <div class="lv__item-head">
            <b>{{ item.productName }}</b>
            <span class="m-badge" :class="{ 'm-badge--amber': itemStatus(item) === 'waiting' || itemStatus(item) === 'review', 'm-badge--red': itemStatus(item) === 'failed', 'm-badge--green': itemStatus(item) === 'done', 'm-badge--blue': itemStatus(item) === 'running' }">{{ itemStatus(item) === 'waiting' ? '等你挑图' : itemStatus(item) === 'review' ? '等你审核' : itemStatus(item) === 'failed' ? '出错了' : itemStatus(item) === 'done' ? '做好了' : `${STAGE_NAME[currentStage(item) || 'product']}中` }}</span>
          </div>

          <template v-if="item.stages.pick?.status === 'waiting'">
            <p class="m-muted small">点图选哪几张拿去做视频（按点的顺序，第几条视频用第几张）</p>
            <div class="lv__grid lv__grid--pick">
              <button v-for="path in launchPickPool(item)" :key="path" type="button" class="lv__pic" :class="{ 'is-on': choice(job, item).includes(path) }" @click="toggleChoice(job, item, path)">
                <img v-if="engineImage(path)" :src="engineImage(path)" alt="" />
                <span v-if="choice(job, item).includes(path)" class="lv__no">{{ choice(job, item).indexOf(path) + 1 }}</span>
              </button>
            </div>
            <div class="lv__actions">
              <button type="button" class="m-btn m-btn--sm" :disabled="acting" @click="confirmPick(job, item, true)">全用默认</button>
              <button type="button" class="m-btn m-btn--sm m-btn--primary" :disabled="acting || !choice(job, item).length" @click="confirmPick(job, item, false)"><Check :size="14" /> 确定，继续</button>
            </div>
          </template>

          <template v-else>
            <div v-if="item.stages.videos?.status === 'running'" class="lv__bar"><span :style="{ width: `${videoProgress(item)}%` }" /><small>做视频 {{ item.stages.videos.done ?? 0 }}/{{ item.stages.videos.total ?? 0 }}</small></div>
            <div v-if="item.images.length" class="lv__grid">
              <span v-for="path in item.images.slice(0, 6)" :key="path" class="lv__pic"><img v-if="engineImage(path)" :src="engineImage(path)" alt="" /></span>
            </div>
            <div v-if="item.longImages && Object.keys(item.longImages).length" class="lv__longs">
              <a v-for="(long, code) in item.longImages" :key="code" class="m-btn m-btn--sm" :href="engineImage(long?.path, 750) || undefined" target="_blank" rel="noreferrer">{{ code }} 详情长图</a>
            </div>
            <div v-for="code in job.markets.filter((market) => item.copy[market])" :key="code" class="lv__copy"><span class="m-tag">{{ code }}</span><span>{{ item.copy[code]!.titles[0] }}</span></div>
            <p v-if="currentStage(item) && item.stages[currentStage(item)!].status === 'failed'" class="m-notice m-notice--red small">{{ STAGE_NAME[currentStage(item)!] }}出错了：{{ item.stages[currentStage(item)!].error }}<button type="button" class="m-btn m-btn--sm" :disabled="acting" @click="launchApi.retry({ jobId: job.id, itemId: item.id, stage: currentStage(item)! }).then(loadJobs)">重试</button></p>
            <button v-if="itemStatus(item) === 'review'" type="button" class="m-btn m-btn--sm m-btn--primary" @click="router.push('/review')">去审核</button>
          </template>
        </section>
      </template>
      <button type="button" class="m-btn m-btn--block" @click="tab = 'new'"><Plus :size="16" /> 再上新一批</button>
    </template>

    <!-- 发布计划 -->
    <template v-else>
      <div v-if="planLoading && !plan" class="m-card m-empty"><LoaderCircle :size="20" class="m-spin" /></div>
      <p v-if="planError" class="m-notice m-notice--amber">{{ planError }}</p>
      <template v-if="plan && summary">
        <p v-if="plan.paused" class="m-notice m-notice--amber">全部暂停中：到点的视频不会提交</p>
        <div class="lv__kpis">
          <div class="m-card m-card--pad"><small>今天发了</small><b>{{ todayPosted }}</b></div>
          <div class="m-card m-card--pad"><small>排队中</small><b>{{ summary.scheduled + summary.waiting + summary.approval }}</b></div>
        </div>
        <div v-for="account in paused" :key="account.uid" class="m-card m-card--pad lv__paused">
          <b><TriangleAlert :size="15" /> {{ account.name }} 已暂停</b>
          <span class="m-muted small">{{ account.failures ? `连着失败 ${account.failures} 次，软件自动停了这个号；` : '' }}排给它的视频先不发</span>
          <button type="button" class="m-btn m-btn--sm m-btn--primary" :disabled="acting" @click="planAct(() => launchApi.resumeAccount(account.uid), '已恢复')">恢复</button>
        </div>
        <section class="m-section m-card m-card--pad">
          <div class="m-section__head"><h2 class="m-section__title">接下来要发</h2></div>
          <div v-if="!next.length" class="m-muted small">没有排队的视频</div>
          <div v-for="post in next" :key="post.key" class="lv__post">
            <span class="lv__thumb"><img v-if="post.thumb && engineImage(post.thumb, 96)" :src="engineImage(post.thumb, 96)" alt="" /></span>
            <span class="lv__post-text"><b>{{ post.accountName }}<template v-if="post.scheduleAt"> · {{ when(post.scheduleAt) }}</template></b><small class="m-muted">{{ post.productName }}<template v-if="post.error"> · {{ post.error }}</template></small></span>
            <span class="m-badge" :class="post.status === 'scheduled' ? 'm-badge--green' : 'm-badge--blue'">{{ post.status === 'scheduled' ? '排队' : '等审核' }}</span>
          </div>
        </section>
      </template>
    </template>
  </main>
</template>

<style scoped>
.small { font-size: 12px; }
.lv { display: flex; flex-direction: column; gap: 12px; }
.lv__tabs { display: flex; gap: 8px; }
.lv__dot { display: inline-block; width: 7px; height: 7px; margin-left: 5px; border-radius: 50%; background: var(--km-warning); vertical-align: 2px; }
.lv__pause { color: var(--km-warning); }
.lv__grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 10px; }
.lv__pic { position: relative; display: block; aspect-ratio: 1; padding: 0; overflow: hidden; border: 2px solid transparent; border-radius: 10px; background: var(--km-border); }
.lv__pic img, .lv__pic :deep(img) { width: 100%; height: 100%; object-fit: cover; }
.lv__grid--pick .lv__pic:not(.is-on) img { opacity: .5; }
.lv__pic.is-on { border-color: var(--m-accent); }
.lv__no { position: absolute; top: 6px; left: 6px; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--m-accent); color: var(--km-ink); font-size: 12px; font-weight: 700; }
.lv__x { position: absolute; top: 4px; right: 4px; display: grid; place-items: center; width: 20px; height: 20px; padding: 0; border: 0; border-radius: 50%; background: rgba(0, 0, 0, .55); color: #fff; }
.lv__line { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 12px; font-size: 13.5px; }
.lv__line > span { display: inline-flex; align-items: center; gap: 6px; }
.lv__step { display: inline-flex; align-items: center; gap: 10px; }
.lv__step button { width: 30px; height: 30px; border: 1px solid var(--theme-border-control); border-radius: 8px; background: transparent; color: inherit; font-size: 16px; }
.vg-switch { flex: none; padding: 6px 0; border: 0; background: none; }
.vg-switch:disabled { opacity: .5; }
.lv__mode { display: flex; flex-direction: column; gap: 4px; }
.lv__start { margin: 12px 0 8px; }
.lv__item { display: flex; flex-direction: column; gap: 10px; }
.lv__item-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.lv__actions { display: flex; gap: 8px; }
.lv__actions .m-btn { flex: 1; justify-content: center; }
.lv__bar { position: relative; height: 22px; overflow: hidden; border-radius: 6px; background: var(--km-border); }
.lv__bar span { position: absolute; inset: 0 auto 0 0; background: color-mix(in srgb, var(--m-accent) 40%, transparent); }
.lv__bar small { position: relative; display: block; padding: 3px 8px; font-size: 12px; }
.lv__longs { display: flex; flex-wrap: wrap; gap: 8px; }
.lv__copy { display: flex; align-items: center; gap: 8px; overflow: hidden; font-size: 13px; white-space: nowrap; text-overflow: ellipsis; }
.lv__kpis { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.lv__kpis small { display: block; font-size: 12px; opacity: .7; }
.lv__kpis b { font-size: 22px; }
.lv__paused { display: flex; flex-direction: column; gap: 8px; border-color: color-mix(in srgb, var(--km-warning) 45%, transparent); }
.lv__paused b { display: flex; align-items: center; gap: 6px; color: var(--km-warning); }
.lv__post { display: flex; align-items: center; gap: 10px; padding: 9px 0; border-top: 1px solid var(--km-border); }
.lv__thumb { width: 42px; height: 42px; flex-shrink: 0; overflow: hidden; border-radius: 8px; background: var(--km-border); }
.lv__thumb img { width: 100%; height: 100%; object-fit: cover; }
.lv__post-text { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
.lv__post-text b { font-size: 13.5px; }
.lv__post-text small { overflow: hidden; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
</style>
