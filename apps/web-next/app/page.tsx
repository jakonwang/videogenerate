import Link from 'next/link'
import { ArrowRight, Bot, ChartColumn, Check, Clapperboard, Download, Globe, Monitor, ScanSearch, Smartphone, UsersRound } from 'lucide-react'

import { PlanCards } from '@/components/site/plan-cards'
import { AdsPreview, AppWindow, CreatorPreview, SourcingPreview, StudioPreview } from '@/components/site/previews'
import { SectionHeading, SiteShell } from '@/components/site/site-shell'
import { cn } from '@/lib/utils'

/** 网页版跟着云服务走（/app/）；没配置云服务地址时去用户中心 */
const CLOUD_BASE = (process.env.NEXT_PUBLIC_CLOUD_API_BASE_URL || '').trim().replace(/\/+$/, '')
const WEB_APP_URL = CLOUD_BASE ? `${CLOUD_BASE}/app/` : '/account'

const FEATURES = [
  {
    icon: ScanSearch,
    color: 'var(--km-info)',
    step: '选品',
    title: '先看什么在卖，再决定做什么',
    desc: '把正在卖的爆款和 1688 货源放在一起比，价格、销量、利润一眼看清。',
    points: ['抖音、TikTok 爆款参考', '按爆款找 1688 货源', '盯住竞品店铺的新品'],
    Preview: SourcingPreview,
  },
  {
    icon: Clapperboard,
    color: 'var(--km-brand-text)',
    step: '出片',
    title: '一条爆款，变成一批你的视频',
    desc: '自动拆解爆款脚本，换成你的商品，再生成分镜、视频和字幕，合成完整成片。',
    points: ['爆款复刻和批量混剪', '商品图换场景、换模特', '字幕用 TikTok 原生字体'],
    Preview: StudioPreview,
  },
  {
    icon: UsersRound,
    color: 'var(--km-ai)',
    step: '发布和达人',
    title: '上架、发布、找达人，不用来回切',
    desc: '商品资料和视频从软件里直接发出去，达人从邀约到出视频全程有记录。',
    points: ['商品上架和批量改价、改库存', '多账号安排发布', '达人邀约、样品和催视频'],
    Preview: CreatorPreview,
  },
  {
    icon: ChartColumn,
    color: 'var(--km-warning)',
    step: '投放',
    title: '哪条素材赚钱，下一批就照着做',
    desc: '读取 GMV Max 投放数据，告诉你哪条该加预算、哪条该停，再去补新素材。',
    points: ['按店铺、商品、素材看回报', '亏损素材及时提醒', '照着好素材再出一批'],
    Preview: AdsPreview,
  },
]

const MANAGER = [
  { title: '每天看一遍店', desc: '成交、投放、库存、达人，有异常先告诉你。' },
  { title: '排好今天该做的事', desc: '按重要程度列清楚，每件都写明原因。' },
  { title: '你点头才执行', desc: '改预算、发消息、审样品，默认都要你批准。' },
]

const DEVICES = [
  { icon: Monitor, title: '电脑端', desc: '功能最全。出片、发布、读取店铺数据都在这里完成。', href: '/download', action: '下载电脑端' },
  { icon: Globe, title: '网页版', desc: '不用安装，打开浏览器登录就能用，界面和电脑端一样。', href: WEB_APP_URL, action: '打开网页版' },
  { icon: Smartphone, title: '手机 App', desc: '随时看数据、审视频、批准 AI 店长的建议。', href: '/download', action: '下载安卓版' },
]

const FAQ = [
  { q: '需要自己准备 AI 平台的 Key 吗？', a: '不需要。会员登录后，模型和存储由我们统一配置，打开就能用。' },
  { q: '一个会员能在几台电脑上用？', a: '按套餐不同可绑定 1–3 台电脑。换电脑时可以在用户中心自助解绑旧设备。' },
  { q: 'AI 会不会自己乱改我的店铺？', a: '改预算、发消息、审样品这类会影响店铺的操作，默认都要你批准后才执行。' },
  { q: '没网的时候能用吗？', a: '登录过的电脑在会员有效期内可以离线使用数天，联网后自动续期。AI 生成本身需要联网。' },
  { q: '怎么付款？', a: '目前使用卡密（兑换码）开通：联系客服购买后，在用户中心兑换即可。续费时长自动叠加。' },
]

export default function HomePage() {
  return (
    <SiteShell>
      <section className="site-wrap grid justify-items-center gap-12 pb-16 pt-14 lg:pb-20 lg:pt-20">
        <div className="grid max-w-[820px] justify-items-center gap-6 text-center">
          <h1 className="site-h1">
            从选品到出单，
            <br />
            一个软件做完
          </h1>
          <p className="site-lead max-w-[600px] text-balance text-[16px]">KLIPMILL 帮 TikTok 卖家选品、出图、出片、发布、投放。AI 每天看店排好待办，你只管拿主意。</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/download" className="vg-btn vg-btn--primary vg-btn--lg">
              <Download className="h-4 w-4" /> 免费下载
            </Link>
            <a href={WEB_APP_URL} className="vg-btn vg-btn--lg">
              打开网页版 <ArrowRight className="h-4 w-4" />
            </a>
          </div>
          <p className="site-muted">不用自己准备 AI Key · 电脑、网页、手机用同一个账号</p>
        </div>
        <AppWindow />
      </section>

      <section id="features" className="site-band scroll-mt-14">
        <div className="site-wrap grid gap-16 py-16 lg:gap-24 lg:py-24">
          <SectionHeading center title="卖货的每一步，都接在一起" desc="上一步的结果直接给下一步用，不用在几个软件之间倒来倒去。" />
          {FEATURES.map(({ icon: Icon, color, step, title, desc, points, Preview }, index) => (
            <article key={step} className="grid items-center gap-8 lg:grid-cols-2 lg:gap-16">
              <div className={cn('grid gap-4', index % 2 === 1 && 'lg:order-2')}>
                <span className="flex items-center gap-2 text-sm font-semibold" style={{ color }}>
                  <Icon size={20} strokeWidth={1.75} /> {step}
                </span>
                <h3 className="text-[clamp(20px,2.2vw,26px)] font-bold leading-[1.3]">{title}</h3>
                <p className="site-lead">{desc}</p>
                <ul className="grid gap-2.5 text-[var(--km-body)]">
                  {points.map((point) => (
                    <li key={point} className="flex items-center gap-2.5">
                      <Check size={16} className="shrink-0" style={{ color }} /> {point}
                    </li>
                  ))}
                </ul>
              </div>
              <Preview />
            </article>
          ))}
        </div>
      </section>

      <section className="site-wrap grid gap-10 py-16 lg:py-24">
        <SectionHeading center title="AI 店长，每天替你看店" desc="它负责盯数据、排优先级，决定权一直在你手里。" />
        <div className="vg-card grid p-0 md:grid-cols-3">
          {MANAGER.map((item, i) => (
            <div key={item.title} className={cn('grid content-start gap-2 p-6', i > 0 && 'border-[var(--km-line)] max-md:border-t md:border-l')}>
              <span className="flex items-center gap-2 text-sm font-semibold text-[var(--km-ai)]">
                <Bot size={18} strokeWidth={1.75} /> 第 {i + 1} 步
              </span>
              <h3 className="text-base font-semibold">{item.title}</h3>
              <p className="text-[var(--km-body)]">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="site-band">
        <div className="site-wrap grid gap-10 py-16 lg:py-24">
          <SectionHeading center title="电脑、网页、手机都能用" desc="同一个账号登录，数据自动同步。" />
          <div className="grid gap-4 md:grid-cols-3">
            {DEVICES.map(({ icon: Icon, title, desc, href, action }) => (
              <article key={title} className="vg-card flex flex-col items-start gap-3 p-6">
                <Icon className="site-icon" />
                <h3 className="text-base font-semibold">{title}</h3>
                <p className="text-[var(--km-body)]">{desc}</p>
                <a href={href} className="site-link mt-auto inline-flex items-center gap-1 pt-1">
                  {action} <ArrowRight size={14} />
                </a>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="site-wrap grid gap-10 py-16 lg:py-24">
        <SectionHeading center title="按时长订阅，功能全开" desc="所有套餐都包含全部功能，区别只在时长和可绑定的电脑数量。" />
        <PlanCards />
      </section>

      <section className="site-band">
        <div className="site-wrap grid max-w-[880px] gap-8 py-16 lg:py-24">
          <SectionHeading center title="常见问题" />
          <div className="vg-card px-6 py-1">
            {FAQ.map((item) => (
              <details key={item.q} className="group border-[var(--km-line)] py-4 [&+&]:border-t [&_summary::-webkit-details-marker]:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-semibold">
                  {item.q}
                  <span className="text-xl leading-none text-[var(--km-muted)] transition group-open:rotate-45">+</span>
                </summary>
                <p className="mt-2 text-[var(--km-body)]">{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="site-wrap grid justify-items-center gap-5 py-16 text-center lg:py-24">
        <h2 className="site-h2">今天就开始出第一批视频</h2>
        <p className="site-lead">下载软件，注册账号，用卡密开通会员就能使用。</p>
        <Link href="/download" className="vg-btn vg-btn--primary vg-btn--lg">
          <Download className="h-4 w-4" /> 免费下载
        </Link>
      </section>
    </SiteShell>
  )
}
