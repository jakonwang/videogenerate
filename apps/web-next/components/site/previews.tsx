import type { LucideIcon } from 'lucide-react'
import {
  Bot,
  Boxes,
  Building2,
  ChartColumn,
  Check,
  CircleDollarSign,
  Clapperboard,
  FolderOpen,
  Gem,
  House,
  Images,
  Play,
  ScanSearch,
  Scissors,
  Send,
  TrendingUp,
  UsersRound,
  Wand2,
} from 'lucide-react'

import { BrandMark } from '@/components/site/site-shell'
import { cn } from '@/lib/utils'

/**
 * 官网上的软件界面示意：菜单和版式照电脑端画，数字都是示例数据（页面上有标注）。
 * 只用规范颜色；示意图对读屏软件隐藏，旁边的文字已经说清楚。
 */

const MENU: ReadonlyArray<{ group?: string; items: ReadonlyArray<[LucideIcon, string]> }> = [
  { items: [[House, '工作总览'], [Bot, 'AI 店长']] },
  { group: '店铺经营', items: [[Building2, '店铺管理'], [Boxes, '商品管理'], [ChartColumn, '经营数据']] },
  { group: '选品找款', items: [[ScanSearch, '数据选品'], [FolderOpen, '我的款式']] },
  { group: '制作视频', items: [[Images, '素材管理'], [Wand2, '拆图换景'], [Clapperboard, '智能出片'], [Scissors, '批量混剪'], [Send, '视频发布']] },
]

const METRICS = [
  { label: '今日成交', value: '₫18.6M', note: '比昨天 +12%', tone: 'success' },
  { label: '投放回报', value: '3.8', note: '目标 3.0', tone: 'success' },
  { label: '今日出片', value: '42 条', note: '6 条待审核', tone: 'warning' },
  { label: '达人在跟进', value: '128 人', note: '9 人待回复', tone: 'info' },
] as const

const TASKS = [
  { name: '珍珠耳环 · 爆款复刻', step: '分镜视频 15 / 24', progress: 62, tone: 'blue', state: '生成中' },
  { name: '编织手链 · 批量混剪', step: '30 条成片', tone: 'amber', state: '待审核' },
  { name: '锆石项链 · 拆图换景', step: '18 张商品图', tone: 'green', state: '已完成' },
  { name: '贝壳戒指 · 视频发布', step: '3 个账号，今晚 20:00', tone: 'violet', state: '已排期' },
  { name: '珍珠发夹 · 爆款复刻', step: '12 条成片', tone: 'green', state: '已完成' },
] as const

const TODO = [
  { icon: TrendingUp, text: '「珍珠耳环」回报 5.2，建议加预算 20%' },
  { icon: CircleDollarSign, text: '2 条素材连续 3 天亏损，建议停掉' },
  { icon: UsersRound, text: '9 位达人申请样品，3 位符合条件' },
  { icon: Boxes, text: '「锆石项链」库存只够卖 4 天，建议补货' },
  { icon: Clapperboard, text: '「编织手链」素材变旧了，建议再出 10 条' },
]

const TONE_TEXT = { success: 'text-[var(--km-success)]', warning: 'text-[var(--km-warning)]', info: 'text-[var(--km-info)]' }

export function AppWindow() {
  return (
    <div className="site-window" aria-hidden="true">
      <div className="site-window__bar">
        <BrandMark size={20} />
        <b>KLIPMILL</b>
        <span className="ml-auto vg-pill vg-pill--gray">示例数据</span>
      </div>
      <div className="site-window__body">
        <div className="site-window__nav">
          {MENU.map((section, i) => (
            <div key={i} className="grid gap-0.5">
              {section.group ? <small>{section.group}</small> : null}
              {section.items.map(([Icon, label]) => (
                <span key={label} className={cn(label === '工作总览' && 'is-active')}>
                  <Icon /> {label}
                </span>
              ))}
            </div>
          ))}
        </div>
        <div className="site-window__main">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {METRICS.map((m) => (
              <div key={m.label} className="site-tile">
                <span className="text-[var(--km-muted)]">{m.label}</span>
                <b className="text-[22px] leading-8 text-[var(--km-text)] max-sm:text-lg">{m.value}</b>
                <span className={cn('text-xs', TONE_TEXT[m.tone])}>{m.note}</span>
              </div>
            ))}
          </div>
          <div className="grid gap-3 lg:grid-cols-[1.5fr_1fr]">
            <div className="site-tile gap-0">
              <b className="pb-2">正在生产</b>
              {TASKS.map((task) => (
                <div key={task.name} className="flex items-center gap-3 border-t border-[var(--km-line)] py-2.5">
                  <span className="site-thumb">
                    <Gem size={16} />
                  </span>
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate font-medium text-[var(--km-text)]">{task.name}</span>
                    <span className="truncate text-xs text-[var(--km-muted)]">{task.step}</span>
                  </span>
                  {'progress' in task ? (
                    <span className="h-1 w-20 overflow-hidden rounded-full bg-[var(--km-border)] max-sm:hidden">
                      <span className="block h-full rounded-full bg-[var(--km-info)]" style={{ width: `${task.progress}%` }} />
                    </span>
                  ) : null}
                  <span className={`vg-pill vg-pill--dot vg-pill--${task.tone}`}>{task.state}</span>
                </div>
              ))}
            </div>
            <div className="site-tile gap-0">
              <span className="flex items-center gap-2 pb-2">
                <b>AI 店长的建议</b>
                <span className="vg-pill vg-pill--violet">5 件待批准</span>
              </span>
              {TODO.map(({ icon: Icon, text }) => (
                <div key={text} className="flex items-start gap-2.5 border-t border-[var(--km-line)] py-2.5 text-[var(--km-body)]">
                  <Icon size={16} className="mt-0.5 shrink-0 text-[var(--km-ai)]" />
                  {text}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ===== 四个功能区旁边的小示意 ===== */

export function SourcingPreview() {
  const rows = [
    { name: '珍珠贝壳耳环', sold: '7 天卖出 2,460', price: '¥4.8', tag: '适合做', tone: 'green' },
    { name: '天然石编织手链', sold: '7 天卖出 1,815', price: '¥6.2', tag: '适合做', tone: 'green' },
    { name: '碎钻锁骨链', sold: '7 天卖出 1,120', price: '¥9.5', tag: '利润偏低', tone: 'amber' },
  ]
  return (
    <div className="vg-card p-5" aria-hidden="true">
      <div className="site-preview__head">
        <b>爆款和货源对照</b>
        <span className="vg-pill vg-pill--gray">示例数据</span>
      </div>
      {rows.map((row) => (
        <div key={row.name} className="flex items-center gap-3 border-t border-[var(--km-line)] py-3">
          <span className="site-thumb site-thumb--lg">
            <Gem size={20} />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate font-medium">{row.name}</span>
            <span className="text-xs text-[var(--km-muted)]">{row.sold}</span>
          </span>
          <span className="grid text-right">
            <span className="text-xs text-[var(--km-muted)]">拿货价</span>
            <b className="tabular-nums">{row.price}</b>
          </span>
          <span className={`vg-pill vg-pill--${row.tone}`}>{row.tag}</span>
        </div>
      ))}
    </div>
  )
}

export function StudioPreview() {
  const steps = ['拆解爆款脚本', '换成你的商品', '生成分镜图和视频', '字幕、配乐、合成']
  return (
    <div className="vg-card p-5" aria-hidden="true">
      <div className="site-preview__head">
        <b>爆款复刻</b>
        <span className="vg-pill vg-pill--blue vg-pill--dot">生成中</span>
      </div>
      <div className="grid gap-5 sm:grid-cols-[1fr_auto]">
        <div className="grid content-center gap-3">
          {steps.map((step, i) => (
            <span key={step} className={cn('flex items-center gap-3', i === 3 && 'text-[var(--km-muted)]')}>
              <span className={cn('site-step', i < 2 && 'is-done', i === 2 && 'is-running')}>{i < 2 ? <Check size={13} /> : i + 1}</span>
              {step}
            </span>
          ))}
        </div>
        <div className="flex justify-center gap-2.5">
          {[0, 1].map((i) => (
            <div key={i} className="site-phone">
              <Gem size={36} className="text-[var(--km-chart-1)]" />
              <span className="site-phone__caption">{i ? 'Đeo lên là xinh' : 'Xinh cỡ này mà'}</span>
              <span className="site-phone__play">
                <Play size={12} />
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function CreatorPreview() {
  const steps = [
    { label: '已邀约', value: 320 },
    { label: '已回复', value: 128 },
    { label: '已寄样', value: 64 },
    { label: '已出视频', value: 41 },
  ]
  return (
    <div className="vg-card p-5" aria-hidden="true">
      <div className="site-preview__head">
        <b>达人合作进度</b>
        <span className="vg-pill vg-pill--gray">示例数据</span>
      </div>
      <div className="grid gap-4 pt-1">
        {steps.map((step) => (
          <div key={step.label} className="grid grid-cols-[64px_1fr_40px] items-center gap-3">
            <span className="text-[var(--km-body)]">{step.label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-[var(--km-raised)]">
              <span className="block h-full rounded-full bg-[var(--km-chart-3)]" style={{ width: `${(step.value / 320) * 100}%` }} />
            </span>
            <b className="text-right tabular-nums">{step.value}</b>
          </div>
        ))}
      </div>
    </div>
  )
}

export function AdsPreview() {
  const bars = [38, 46, 41, 58, 66, 62, 84]
  const rows = [
    { name: '佩戴特写 01', roi: '5.2', tag: '加预算', tone: 'green' },
    { name: '开箱展示 04', roi: '3.1', tag: '继续跑', tone: 'blue' },
    { name: '场景摆拍 02', roi: '0.8', tag: '建议停', tone: 'red' },
  ]
  return (
    <div className="vg-card p-5" aria-hidden="true">
      <div className="site-preview__head">
        <b>素材投放表现</b>
        <span className="vg-pill vg-pill--gray">示例数据</span>
      </div>
      <div className="flex h-24 items-end gap-2 pb-4">
        {bars.map((h, i) => (
          <span key={i} className="flex-1 rounded-t bg-[var(--km-chart-4)]" style={{ height: `${h}%` }} />
        ))}
      </div>
      {rows.map((row) => (
        <div key={row.name} className="flex items-center gap-3 border-t border-[var(--km-line)] py-2.5">
          <span className="min-w-0 flex-1 truncate">{row.name}</span>
          <span className="text-xs text-[var(--km-muted)]">回报</span>
          <b className="w-8 text-right tabular-nums">{row.roi}</b>
          <span className="flex w-16 justify-end">
            <span className={`vg-pill vg-pill--${row.tone}`}>{row.tag}</span>
          </span>
        </div>
      ))}
    </div>
  )
}
