import type { Component } from 'vue'
import { BarChart3, Boxes, ChartLine, CirclePlus, ListChecks, Building2, Clapperboard, Drama, Film, FolderOpen, KeyRound, Layers, LayoutDashboard, CopyPlus, Images, LayoutTemplate, ListVideo, Megaphone, Package, PlaySquare, Radio, Scissors, Sparkles, UserRound, Users, Wand2 } from 'lucide-vue-next'
import { canOpen } from '@/lib/teamAccess'
import { goodsSection, goodsTabs, type GoodsSection } from './goodsTabs'

/**
 * 侧边栏的合并入口：一个入口下的几个页面在页面上方用标签切换（菜单更短，功能都还在、地址不变）。
 * 电脑端（MainLayout）和网页（apps/mobile WebShell）共用这一份。
 *
 * `paths` 同时列出电脑端和网页的地址（网页上有几个页面地址不同），用来判断当前在哪个标签。
 */
export type SectionTab = {
  key: string
  /** 电脑端地址（网页上会跳到对应的网页地址） */
  to: string
  labelKey: string
  /** 网页外壳没有电脑端文案包时用 */
  zh: string
  icon: Component
  /** 同一个地址靠参数分标签的（商品管理）才看 query */
  match: (path: string, query?: Record<string, unknown>) => boolean
  /** 标签后面的数字 */
  count?: () => number | undefined
  /** 现在用不了就不显示 */
  show?: () => boolean
  testid?: string
  /** 要用电脑上的账号：网页不显示标签（网页在 tk创意室里，电脑有账号时另给入口） */
  desktopOnly?: boolean
}

export type SectionGroup = {
  key: 'aiVideo' | 'production' | 'library' | 'products' | 'insights' | 'goods' | 'creators' | 'ads'
  /** 侧边栏上这个入口的名字（标签条左侧也显示） */
  labelKey: string
  zh: string
  icon: Component
  tabs: SectionTab[]
}

const exact = (...paths: string[]) => (path: string) => paths.includes(path)
const under = (...prefixes: string[]) => (path: string) => prefixes.some((p) => path === p || path.startsWith(`${p}/`))
const goodsPane = (section: GoodsSection) => (path: string, query?: Record<string, unknown>) => under('/launch')(path) && goodsSection(query) === section
const withStore = () => goodsTabs.store !== false

export const SECTION_GROUPS: SectionGroup[] = [
  {
    // AI 出片：复刻 / 剧情创意 / tk创意室 / 图生视频（旧版复刻从爆款复刻页的「更多」进；复刻项目里面有自己的步骤条，不显示这些标签）
    key: 'aiVideo',
    labelKey: 'ai.nav.aiVideo',
    zh: '智能出片',
    icon: Clapperboard,
    tabs: [
      { key: 'clone', to: '/clone', labelKey: 'ai.nav.tabs.clone', zh: '爆款复刻', icon: CopyPlus, match: exact('/clone', '/clone/cloud', '/clone-old') },
      { key: 'story', to: '/story', labelKey: 'ai.nav.tabs.story', zh: '剧情创意', icon: Drama, match: under('/story'), desktopOnly: true },
      { key: 'creative', to: '/plugins/tiktok-creative-studio', labelKey: 'ai.nav.tabs.creative', zh: 'tk创意室', icon: Wand2, match: under('/plugins/tiktok-creative-studio', '/creative') },
      { key: 'muse', to: '/plugins/muse-creative-studio', labelKey: 'ai.nav.tabs.muse', zh: 'Muse创意室', icon: Sparkles, match: under('/plugins/muse-creative-studio'), desktopOnly: true },
      { key: 'livePhoto', to: '/plugins/live-photo-generator', labelKey: 'ai.nav.tabs.livePhoto', zh: '图生视频', icon: PlaySquare, match: under('/plugins/live-photo-generator', '/image-to-video') },
    ],
  },
  {
    // 批量混剪：总览 / 混剪工作台 / 素材池 / 模板库 / 任务
    key: 'production',
    labelKey: 'ai.nav.production',
    zh: '批量混剪',
    icon: Scissors,
    tabs: [
      { key: 'overview', to: '/production', labelKey: 'ai.nav.tabs.overview', zh: '总览', icon: LayoutDashboard, match: exact('/production') },
      { key: 'mix', to: '/production/mix', labelKey: 'ai.nav.tabs.mix', zh: '混剪工作台', icon: Film, match: under('/production/mix', '/production/create') },
      { key: 'pool', to: '/production/pool', labelKey: 'ai.nav.tabs.pool', zh: '素材池', icon: Layers, match: under('/production/pool') },
      { key: 'mixLibrary', to: '/production/library', labelKey: 'ai.nav.tabs.mixLibrary', zh: '成片库', icon: Clapperboard, match: under('/production/library') },
      { key: 'templates', to: '/templates', labelKey: 'ai.nav.tabs.templates', zh: '模板库', icon: LayoutTemplate, match: under('/templates') },
      { key: 'tasks', to: '/production/tasks', labelKey: 'ai.nav.tabs.tasks', zh: '任务', icon: ListVideo, match: under('/production/tasks') },
    ],
  },
  {
    // 素材管理：素材 / 视频模特（复刻用）/ 图片模特（智能修图用）/ 场景（智能修图、拆图换景共用）
    key: 'library',
    labelKey: 'ai.nav.assets',
    zh: '素材管理',
    icon: Images,
    tabs: [
      { key: 'assets', to: '/asset-library', labelKey: 'ai.nav.tabs.assets', zh: '素材', icon: Images, match: under('/asset-library', '/assets') },
      { key: 'models', to: '/models', labelKey: 'ai.nav.tabs.models', zh: '视频模特', icon: Sparkles, match: under('/models') },
      { key: 'photoModels', to: '/photo-models', labelKey: 'ai.nav.tabs.photoModels', zh: '图片模特', icon: UserRound, match: under('/photo-models') },
      { key: 'scenes', to: '/scenes', labelKey: 'ai.nav.tabs.scenes', zh: '场景', icon: Images, match: under('/scenes') },
    ],
  },
  {
    // 我的款式：自己的款（款号、原图、素材、成本）；店铺里在卖的商品在「商品管理」（/launch）。（「上架」入口已去掉；上架助手的生成能力一键上新 / AI 店长还在用，页面地址保留）
    key: 'products',
    labelKey: 'ai.nav.products',
    zh: '我的款式',
    icon: FolderOpen,
    tabs: [
      { key: 'products', to: '/products', labelKey: 'ai.nav.tabs.products', zh: '款式', icon: FolderOpen, match: under('/products') },
    ],
  },
  // 店铺经营按「我要做什么」分四项：看结果 / 管货 / 找人带货 / 投流
  {
    // 经营数据：总览 / 各店 / 直播 / 店铺账号
    key: 'insights',
    labelKey: 'ai.nav.insights',
    zh: '经营数据',
    icon: BarChart3,
    tabs: [
      { key: 'insights', to: '/insights', labelKey: 'ai.nav.tabs.overview', zh: '总览', icon: LayoutDashboard, match: under('/insights') },
      { key: 'shops', to: '/shops', labelKey: 'ai.nav.tabs.stores', zh: '各店', icon: Building2, match: (path) => under('/shops')(path) && path !== '/shops/accounts' },
      { key: 'live', to: '/insights-live', labelKey: 'liveBoard.tab', zh: '直播', icon: Radio, match: exact('/insights-live'), desktopOnly: true },
      { key: 'shopAccounts', to: '/shops/accounts', labelKey: 'ai.nav.tabs.shopAccounts', zh: '店铺账号', icon: KeyRound, match: exact('/shops/accounts') },
    ],
  },
  {
    // 商品管理：店铺商品 / 上新 / 进度 / 库存补货 / 商品分析（除了库存补货都是 /launch，靠 ?pane= 区分，见 goodsTabs.ts）
    key: 'goods',
    labelKey: 'ai.nav.launch',
    zh: '商品管理',
    icon: Package,
    tabs: [
      { key: 'store', to: '/launch', labelKey: 'ai.nav.tabs.goods', zh: '店铺商品', icon: Package, match: goodsPane('store'), count: () => goodsTabs.storeTotal, show: withStore, testid: 'launch-store' },
      { key: 'new', to: '/launch?pane=new', labelKey: 'ai.nav.tabs.launchNew', zh: '上新', icon: CirclePlus, match: goodsPane('new'), testid: 'launch-flow' },
      { key: 'progress', to: '/launch?pane=progress', labelKey: 'ai.nav.tabs.launchProgress', zh: '进度', icon: ListChecks, match: goodsPane('progress'), count: () => goodsTabs.progress, testid: 'launch-progress-tab' },
      { key: 'inventory', to: '/plugins/seller-inventory', labelKey: 'ai.nav.tabs.inventory', zh: '库存补货', icon: Boxes, match: under('/plugins/seller-inventory', '/sales') },
      { key: 'analysis', to: '/launch?pane=analysis', labelKey: 'ai.nav.tabs.goodsAnalysis', zh: '商品分析', icon: ChartLine, match: goodsPane('analysis'), show: withStore, testid: 'launch-analysis' },
    ],
  },
  {
    // 达人管理：五个步骤在页内切换
    key: 'creators',
    labelKey: 'ai.nav.creators',
    zh: '达人管理',
    icon: Users,
    tabs: [{ key: 'creators', to: '/plugins/tiktok-creator-hub', labelKey: 'ai.nav.tabs.creators', zh: '达人', icon: Users, match: under('/plugins/tiktok-creator-hub', '/creators') }],
  },
  {
    key: 'ads',
    labelKey: 'ai.nav.ads',
    zh: '广告投放',
    icon: Megaphone,
    tabs: [{ key: 'gmv', to: '/plugins/tiktok-gmv-max-optimizer', labelKey: 'ai.nav.tabs.gmv', zh: 'GMV MAX', icon: Megaphone, match: under('/plugins/tiktok-gmv-max-optimizer', '/gmv') }],
  },
]

/** 旧版复刻的任务列表：电脑端单独一页；网页没有新拍法，/clone 就是它 */
export const oldClonePath = () => (window.api.viralShoot ? '/clone-old' : '/clone')

export function sectionForPath(path: string, query?: Record<string, unknown>): { group: SectionGroup; tab: SectionTab } | null {
  for (const group of SECTION_GROUPS) {
    const tab = group.tabs.find((item) => item.match(path, query))
    if (tab) return { group, tab }
  }
  return null
}

export const sectionGroup = (key: SectionGroup['key']) => SECTION_GROUPS.find((group) => group.key === key)!

/** 侧边栏点合并入口时，回到上次用的那个标签 */
const LAST_TAB_KEY = 'vg-nav-last-tab'
export function rememberSectionTab(path: string, query?: Record<string, unknown>) {
  const hit = sectionForPath(path, query)
  if (!hit) return
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_TAB_KEY) || '{}') as Record<string, string>
    if (saved[hit.group.key] === hit.tab.key) return
    localStorage.setItem(LAST_TAB_KEY, JSON.stringify({ ...saved, [hit.group.key]: hit.tab.key }))
  } catch {
    // storage unavailable: always open the first tab
  }
}
/** 成员没权限的标签跳过；都没有时返回第一个（调用处按 canOpen 隐藏整个入口） */
export function lastSectionTab(key: SectionGroup['key']): SectionTab {
  const all = sectionGroup(key).tabs
  const open = all.filter((tab) => (tab.show?.() ?? true) && canOpen(tab.to))
  const tabs = open.length ? open : all
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_TAB_KEY) || '{}') as Record<string, string>
    return tabs.find((tab) => tab.key === saved[key]) ?? tabs[0]!
  } catch {
    return tabs[0]!
  }
}

/** 侧边栏入口是否高亮：当前在这个入口下的任一标签（复刻项目里面也算复刻） */
export function sectionActive(key: SectionGroup['key'], path: string) {
  if (key === 'aiVideo' && under('/clone')(path)) return true
  return sectionGroup(key).tabs.some((tab) => tab.match(path))
}
