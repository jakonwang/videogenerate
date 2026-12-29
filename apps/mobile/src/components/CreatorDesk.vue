<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Bot, Check, ChevronLeft, CircleAlert, Clock, Inbox, Languages, LoaderCircle, Package, WifiOff, X } from 'lucide-vue-next'
import type { AiManagerCreatorShop, AiManagerInboxItem, AiManagerProposal, AiManagerSampleItem, AiManagerState } from '@shared/aiManager'
import { isChineseReply } from '@/lib/replyText'
import { toast } from '@/lib/toast'

/**
 * 手机「经营 → 达人」顶上：店长的达人批准卡、待审样品、新消息。
 * 电脑开着时直接交给电脑去做；电脑没开时操作先排队，电脑一开机就去平台执行。
 */
type ManagerApi = {
  aiManagerState: () => Promise<AiManagerState>
  aiManagerApprove: (id: string) => Promise<unknown>
  aiManagerSkip: (id: string) => Promise<unknown>
  aiManagerCreatorSample: (input: { shopId: string; applyId: string; action: 'approve' | 'reject' }) => Promise<unknown>
  aiManagerCreatorReply: (input: { shopId: string; conversationId: string; text: string; zh?: string; lang?: string }) => Promise<unknown>
}
type InboxApi = { inboxTranslate: (input: { shopId: string; conversationId: string; text: string }) => Promise<{ lang: string; text: string }> }
const inboxApi = () => (window as unknown as { api?: { tiktokCreatorHub?: InboxApi } }).api?.tiktokCreatorHub
const api = () => (window as unknown as { api?: { contentHub?: ManagerApi } }).api?.contentHub

const state = ref<AiManagerState | null>(null)
const loading = ref(true)
const busy = ref('')
async function load() {
  const target = api()
  if (!target?.aiManagerState) { loading.value = false; return }
  try { state.value = await target.aiManagerState() } catch { state.value = null } finally { loading.value = false }
}
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { void load(); timer = setInterval(() => void load(), 60_000) })
onBeforeUnmount(() => clearInterval(timer))

const offline = computed(() => state.value?.offline)
const shops = computed(() => state.value?.creators?.shops || [])
const shopIndex = ref(0)
const shop = computed<AiManagerCreatorShop | undefined>(() => shops.value[Math.min(shopIndex.value, shops.value.length - 1)])
const approvals = computed(() => (state.value?.pending || []).filter((item) => item.area === 'creators' && item.status !== 'failed'))
const money = (value: number, currency = '') => {
  const abs = Math.abs(value)
  const text = abs >= 1e9 ? `${(value / 1e9).toFixed(2)}B` : abs >= 1e6 ? `${(value / 1e6).toFixed(2)}M` : abs >= 1e4 ? `${Math.round(value / 1e3)}K` : String(Math.round(value))
  return currency ? `${text} ${currency}` : text
}
const compactNum = (value: number) => (value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `${(value / 1e3).toFixed(1)}K` : String(Math.round(value || 0)))
const ago = (at: number) => { const h = Math.max(1, Math.round((Date.now() - at) / 3_600_000)); return h < 48 ? `${h} 小时` : `${Math.round(h / 24)} 天` }
const left = (at: number) => { const h = Math.max(0, Math.round((at - Date.now()) / 3_600_000)); return h < 48 ? `${h} 小时` : `${Math.round(h / 24)} 天` }
const initial = (handle: string) => (handle || '?').slice(0, 1).toUpperCase()
const doneText = (result: unknown) => ((result as { queued?: boolean })?.queued ? '已排队，电脑开机后执行' : '已交给电脑去做')

const REPLY_ERRORS: Array<[RegExp, string]> = [
  [/INBOX_CHINESE_TEXT/, '这是中文，达人看不懂；先翻译再发'],
  [/INBOX_CHECK_FIRST/, '上一条还没确认发没发出去，过一分钟再试'],
  [/INBOX_ALREADY_SENT/, '这句其实已经发出去了，没有重发'],
  [/INBOX_NO_CONVERSATION/, '电脑上没找到这个会话，请在电脑上看'],
  [/INBOX_TRANSLATE_FAILED/, '翻译失败，再点一次试试'],
  [/INBOX_SEND_UNSURE/, '点了发送，还不确定发出去没有，请在电脑上看一眼'],
  [/INBOX_/, '没发成，请在电脑上的收件箱里看一下'],
  [/LOGIN_EXPIRED/, '店铺登录过期了，请在电脑上重新登录'],
]
function errorText(error: unknown) {
  const message = (error as Error)?.message || '没成功，请稍后再试'
  return REPLY_ERRORS.find(([test]) => test.test(message))?.[1] || message
}

async function act(key: string, run: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = key
  try {
    toast(doneText(await run()))
    await load()
  } catch (error) {
    toast(errorText(error))
  } finally {
    busy.value = ''
  }
}
const approve = (item: AiManagerProposal) => act(item.id, () => api()!.aiManagerApprove(item.id))
const skip = (item: AiManagerProposal) => act(`skip:${item.id}`, () => api()!.aiManagerSkip(item.id))

/** Claude 值班的意见（老版本电脑上报的没有这一项）；审样品、回消息的弹层里也要在按钮前看到 */
const claudeText = (note: NonNullable<AiManagerProposal['claude']>) => (note.verdict === 'hold' ? 'Claude：先别做' : 'Claude：可以做')
const claudeFor = (tool: string) => approvals.value.find((item) => item.tool === tool && item.claude && item.shopName === shop.value?.shopName)?.claude
const sampleClaude = computed(() => claudeFor('creator_samples'))
const replyClaude = computed(() => claudeFor('creator_reply'))

/* 审样品：一个一个看 */
const reviewing = ref(false)
const reviewIndex = ref(0)
const doneSamples = ref(new Set<string>())
const samples = computed(() => (shop.value?.samples || []).filter((item) => !doneSamples.value.has(item.applyId)))
const sample = computed<AiManagerSampleItem | undefined>(() => samples.value[Math.min(reviewIndex.value, samples.value.length - 1)])
const nextSample = computed(() => samples.value[reviewIndex.value + 1])
function decideSample(action: 'approve' | 'reject') {
  const item = sample.value
  const target = shop.value
  if (!item || !target) return
  void act(`sample:${item.applyId}`, async () => {
    const result = await api()!.aiManagerCreatorSample({ shopId: target.shopId, applyId: item.applyId, action })
    doneSamples.value = new Set([...doneSamples.value, item.applyId])
    if (!samples.value.length) reviewing.value = false
    return result
  })
}

/** 点开看过私信的待批准事项 */
const shown = ref(new Set<string>())

/* 回消息 */
const chat = ref<AiManagerInboxItem | null>(null)
const replyText = ref('')
/** 打开这条消息时是哪家店（刷新后店铺顺序可能变） */
const chatShopId = ref('')
/** 翻好的那句：zh 是当时写的中文，改了字就作废 */
const translated = ref<{ zh: string; text: string; lang: string } | null>(null)
const translating = ref(false)
const TRANSLATE_OFFLINE = '电脑没开，翻译不了。可以直接用越南语写，或等电脑上线'
const translateError = ref('')
watch(replyText, (value) => {
  translateError.value = ''
  if (translated.value && translated.value.zh !== value.trim()) translated.value = null
})
const replyDraft = computed(() => approvals.value.find((item) => item.tool === 'creator_reply')?.chats?.find((entry) => entry.id === chat.value?.conversationId))
function openChat(item: AiManagerInboxItem) {
  chat.value = item
  chatShopId.value = shop.value?.shopId || ''
  translateSeq += 1
  translating.value = false
  translated.value = null
  translateError.value = ''
  const draft = approvals.value.find((entry) => entry.tool === 'creator_reply')?.chats?.find((entry) => entry.id === item.conversationId)
  replyText.value = draft?.reply || ''
}
const needTranslate = computed(() => !translated.value && isChineseReply(replyText.value))
let translateSeq = 0
async function translateReply() {
  const item = chat.value
  const zh = replyText.value.trim()
  if (!item || !zh) return
  const mine = ++translateSeq
  // 翻的时候换了人、改了字：结果不要
  const still = () => mine === translateSeq && chat.value?.conversationId === item.conversationId && replyText.value.trim() === zh
  translating.value = true
  translateError.value = ''
  try {
    const target = inboxApi()
    if (!target) throw Object.assign(new Error(TRANSLATE_OFFLINE), { code: 'DESKTOP_OFFLINE' })
    const result = await target.inboxTranslate({ shopId: chatShopId.value, conversationId: item.conversationId, text: zh })
    if (!still()) return
    // 翻回来还是中文（对方不说中文）：不能拿去发
    if (!result?.text?.trim() || isChineseReply(result.text, result.lang)) throw new Error('INBOX_TRANSLATE_FAILED')
    translated.value = { zh, text: result.text.trim(), lang: result.lang }
  } catch (error) {
    if (still()) translateError.value = (error as { code?: string })?.code === 'DESKTOP_OFFLINE' ? TRANSLATE_OFFLINE : errorText(error)
  } finally {
    if (mine === translateSeq) translating.value = false
  }
}
function sendReply() {
  const item = chat.value
  const shopId = chatShopId.value
  const ready = translated.value
  const text = ready?.text || replyText.value.trim()
  if (!item || !shopId || !text) return
  if (isChineseReply(text, ready?.lang)) { void translateReply(); return }
  const zh = ready ? ready.zh : replyDraft.value && replyDraft.value.reply === text ? replyDraft.value.replyZh : undefined
  void act(`reply:${item.conversationId}`, async () => {
    const result = await api()!.aiManagerCreatorReply({ shopId, conversationId: item.conversationId, text, zh, lang: ready?.lang })
    if (chat.value?.conversationId === item.conversationId) chat.value = null
    return result
  })
}
const TOOL_ICON: Record<string, string> = { creator_samples: '样', creator_invite: '邀', creator_groups: '组', creator_nudge: '催', creator_reply: '回', creator_spark: '码' }
</script>

<template>
  <section v-if="!loading && state && (shop || approvals.length)" class="cd" data-testid="mobile-creator-desk">
    <div v-if="offline" class="cd__off"><WifiOff :size="14" />电脑没开：你的操作会先排队，开机后执行<template v-if="offline.queued"> · 已排 {{ offline.queued }} 件</template></div>

    <div v-if="shops.length > 1" class="cd__shops">
      <button v-for="(item, index) in shops" :key="item.shopId" type="button" :class="{ 'is-active': index === shopIndex }" @click="shopIndex = index">{{ item.shopName }}</button>
    </div>

    <div v-if="shop" class="cd__k3">
      <div><small>昨天达人成交</small><b>{{ money(shop.gmv) }}</b></div>
      <div :class="{ warn: shop.pendingSamples > 0 }"><small>待审样品</small><b>{{ shop.pendingSamples }}</b></div>
      <div><small>没回的消息</small><b>{{ shop.repliesWaiting }}</b></div>
    </div>

    <div v-if="approvals.length" class="m-card cd__card">
      <div class="cd__hd"><Bot :size="15" />店长等你批准<small>{{ approvals.length }} 条</small></div>
      <div v-for="item in approvals" :key="item.id" class="cd__item" :class="{ 'has-claude': item.claude }">
        <span class="cd__pic">{{ TOOL_ICON[item.tool] || '达' }}</span>
        <div><b>{{ item.title }}</b><small>{{ item.reason }}</small></div>
        <p v-if="item.claude" class="cd__claude" :class="{ hold: item.claude.verdict === 'hold' }" data-testid="mobile-claude-note"><b>{{ claudeText(item.claude) }}</b>{{ item.claude.why }}</p>
        <span v-if="item.queued" class="cd__queued"><Clock :size="12" />排队中</span>
        <span v-else-if="item.status === 'running'" class="cd__queued"><LoaderCircle :size="12" class="spin" />在做</span>
        <span v-else-if="item.tool === 'creator_samples' && shop?.samples.length" class="cd__btns"><button type="button" class="m-btn m-btn--sm m-btn--primary" @click="reviewing = true; reviewIndex = 0">看</button></span>
        <span v-else-if="item.tool !== 'creator_reply' && (item.chats?.length || item.people?.length) && !shown.has(item.id)" class="cd__btns"><button type="button" class="m-btn m-btn--sm m-btn--primary" @click="shown = new Set([...shown, item.id])">看</button></span>
        <span v-else class="cd__btns">
          <button type="button" class="m-btn m-btn--sm" :disabled="!!busy" @click="skip(item)">不要</button>
          <button type="button" class="m-btn m-btn--sm m-btn--primary" :disabled="!!busy" @click="approve(item)">同意</button>
        </span>
        <!-- 店长写好的私信、挑好的达人：看过再同意 -->
        <div v-if="shown.has(item.id)" class="cd__drafts">
          <div v-for="draft in item.chats" :key="draft.id"><b>@{{ draft.handle }}</b><small>{{ draft.them }}</small><p>{{ draft.reply }}</p><small v-if="draft.replyZh">中文：{{ draft.replyZh }}</small></div>
          <template v-if="!item.chats?.length"><div v-for="person in item.people" :key="person.id"><b>@{{ person.handle }}</b><small>{{ [person.sub, person.note].filter(Boolean).join(' · ') }}</small></div></template>
        </div>
      </div>
    </div>

    <div v-if="shop && samples.length" class="m-card cd__card">
      <div class="cd__hd"><Package :size="15" />待审样品<small>{{ samples.length }} 份</small></div>
      <button type="button" class="cd__row" @click="reviewing = true; reviewIndex = 0">
        <span>一个一个审：带这位达人以前寄样、发视频、带货的记录</span><b>开始</b>
      </button>
    </div>

    <div v-if="shop && shop.inbox.length" class="m-card cd__card">
      <div class="cd__hd"><Inbox :size="15" />新消息<small>{{ shop.inbox.length }} 条</small></div>
      <button v-for="item in shop.inbox.slice(0, 6)" :key="item.conversationId" type="button" class="cd__item cd__msg" @click="openChat(item)">
        <span class="cd__av"><img v-if="item.avatar" :src="item.avatar" alt="" referrerpolicy="no-referrer" /><template v-else>{{ initial(item.handle) }}</template></span>
        <div><b>@{{ item.handle }}</b><small>{{ item.lastZh || item.lastText }}</small></div>
        <span class="cd__ago">{{ ago(item.lastAt) }}</span>
      </button>
    </div>

    <!-- 审样品 -->
    <div v-if="reviewing && sample && shop" class="cd__sheet">
      <div class="cd__sheet-hd"><button type="button" @click="reviewing = false"><ChevronLeft :size="20" /></button><b>审样品</b><span>{{ Math.min(reviewIndex + 1, samples.length) }} / {{ samples.length }}</span></div>
      <div class="cd__sheet-bd">
        <div class="cd__top">
          <span class="cd__av is-lg"><img v-if="sample.avatar" :src="sample.avatar" alt="" referrerpolicy="no-referrer" /><template v-else>{{ initial(sample.handle) }}</template></span>
          <div><b>@{{ sample.handle }}</b><small>{{ compactNum(sample.followers) }} 粉<template v-if="sample.level"> · <em :class="{ bad: sample.level === 'C' }">{{ sample.level }} 级</em></template></small></div>
        </div>
        <div class="cd__prod">
          <img v-if="sample.productImage" :src="sample.productImage" alt="" referrerpolicy="no-referrer" />
          <div><b>{{ sample.productTitle }}</b><small>申请 {{ ago(sample.appliedAt) }}前<template v-if="sample.cost"> · 样品成本 {{ money(sample.cost, shop.currency) }}</template></small></div>
        </div>
        <div class="cd__grid">
          <div>平台履约率<b :class="{ bad: sample.platformRate != null && sample.platformRate < 0.5 }">{{ sample.platformRate != null ? `${Math.round(sample.platformRate * 100)}%` : '没读到' }}</b></div>
          <div>以前寄样<b>{{ sample.shipped }} 次</b></div>
          <div>发了视频<b :class="{ bad: sample.shipped > 0 && sample.videos === 0 }">{{ sample.videos }} 条</b></div>
          <div>带来成交<b>{{ money(sample.gmv, shop.currency) }}</b></div>
          <div>待审还剩<b>{{ sample.expireAt ? left(sample.expireAt) : '—' }}</b></div>
        </div>
        <div class="cd__why" :class="sample.verdict"><CircleAlert :size="14" />店长{{ sample.verdict === 'approve' ? '建议通过' : sample.verdict === 'reject' ? '建议拒绝' : '没把握' }}：{{ sample.why }}</div>
        <p v-if="sampleClaude" class="cd__claude" :class="{ hold: sampleClaude.verdict === 'hold' }"><b>{{ claudeText(sampleClaude) }}</b>{{ sampleClaude.why }}</p>
        <div class="cd__two">
          <button type="button" class="m-btn m-btn--danger" :disabled="!!busy" @click="decideSample('reject')"><X :size="16" />拒绝</button>
          <button type="button" class="m-btn m-btn--primary" :disabled="!!busy" @click="decideSample('approve')"><Check :size="16" />通过</button>
        </div>
        <p v-if="nextSample" class="cd__next">下一位：@{{ nextSample.handle }} · {{ compactNum(nextSample.followers) }} 粉</p>
        <p class="cd__next">拒绝原因按「达人履约记录不好」提交</p>
      </div>
    </div>

    <!-- 回消息 -->
    <div v-if="chat && shop" class="cd__sheet">
      <div class="cd__sheet-hd"><button type="button" @click="chat = null"><ChevronLeft :size="20" /></button><b>@{{ chat.handle }}</b><span><template v-if="chat.level">{{ chat.level }} 级 · </template>带货 {{ money(chat.gmv, shop.currency) }}</span></div>
      <div class="cd__sheet-bd">
        <div class="cd__bubble">{{ chat.lastText }}<small v-if="chat.lastZh">中文：{{ chat.lastZh }}</small></div>
        <label class="cd__label">{{ replyDraft ? '店长写的回复 · 可以改' : '你的回复' }}</label>
        <textarea v-model="replyText" class="m-input cd__ta" rows="4" placeholder="写回复，可以写中文" data-testid="mobile-reply-text"></textarea>
        <small v-if="replyDraft && replyText === replyDraft.reply && replyDraft.replyZh" class="cd__zh">中文：{{ replyDraft.replyZh }}</small>
        <p v-if="replyClaude" class="cd__claude" :class="{ hold: replyClaude.verdict === 'hold' }"><b>{{ claudeText(replyClaude) }}</b>{{ replyClaude.why }}</p>
        <div v-if="translated" class="cd__bubble" data-testid="mobile-reply-translated"><span><b>达人会看到：</b>{{ translated.text }}</span><small>中文原文：{{ translated.zh }}</small></div>
        <p v-if="translateError" class="cd__off" role="alert"><CircleAlert :size="14" />{{ translateError }}</p>
        <button v-if="needTranslate" type="button" class="m-btn m-btn--primary cd__send" :disabled="!!busy || translating" data-testid="mobile-reply-translate" @click="translateReply"><LoaderCircle v-if="translating" :size="16" class="spin" /><Languages v-else :size="16" />{{ translating ? '正在翻译…' : '翻译看看' }}</button>
        <button v-else type="button" class="m-btn m-btn--primary cd__send" :disabled="!!busy || !replyText.trim()" data-testid="mobile-reply-send" @click="sendReply">发送</button>
        <p class="cd__next">要看整段聊天，在电脑上打开「达人管理 → 消息」</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.cd { display: flex; flex-direction: column; gap: 10px; margin-bottom: 12px; }
.cd__off { margin: 0; display: flex; align-items: center; gap: 6px; padding: 9px 12px; border-radius: 12px; background: color-mix(in srgb, var(--m-amber) 12%, transparent); color: var(--m-amber); font-size: 12.5px; }
.cd__shops { display: flex; gap: 6px; overflow-x: auto; }
.cd__shops button { flex: none; height: 30px; padding: 0 12px; border: 1px solid var(--theme-border); border-radius: 15px; background: var(--theme-panel); color: var(--theme-text-muted); font-size: 12.5px; }
.cd__shops button.is-active { border-color: var(--m-accent); color: var(--theme-text); }
.cd__k3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.cd__k3 > div { display: flex; flex-direction: column; gap: 4px; padding: 12px; border: 1px solid var(--theme-border); border-radius: 12px; background: var(--theme-panel); }
.cd__k3 small { font-size: 11.5px; color: var(--theme-text-muted); }
.cd__k3 b { font-size: 20px; font-variant-numeric: tabular-nums; }
.cd__k3 .warn b { color: var(--m-amber); }
.cd__card { padding: 4px 0; }
.cd__hd { display: flex; align-items: center; gap: 6px; padding: 10px 14px 6px; font-size: 13.5px; font-weight: 700; }
.cd__hd svg { color: var(--m-accent); }
.cd__hd small { margin-left: auto; font-size: 12px; font-weight: 400; color: var(--theme-text-muted); }
.cd__item { display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: 10px; align-items: center; width: 100%; padding: 10px 14px; border: 0; border-top: 1px solid var(--theme-border); background: none; color: inherit; text-align: left; }
.cd__item b { display: block; overflow: hidden; font-size: 13.5px; white-space: nowrap; text-overflow: ellipsis; }
.cd__item small { display: -webkit-box; overflow: hidden; -webkit-line-clamp: 2; -webkit-box-orient: vertical; font-size: 12px; color: var(--theme-text-muted); }
.cd__pic { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 9px; background: color-mix(in srgb, var(--m-accent) 15%, transparent); color: var(--m-accent); font-size: 13px; font-weight: 800; }
.cd__btns { display: flex; gap: 6px; }
/* 有 Claude 意见时：意见占一整行，按钮排在它下面 */
.cd__item.has-claude > div:nth-child(2) { grid-column: 2 / -1; }
.cd__item.has-claude > .cd__btns, .cd__item.has-claude > .cd__queued { grid-column: 1 / -1; justify-self: end; }
.cd__claude { grid-column: 1 / -1; margin: 0; padding: 8px 10px; border-radius: var(--km-radius-sm); background: var(--km-ai-bg); color: var(--theme-text); font-size: 12.5px; line-height: 1.5; overflow-wrap: anywhere; }
.cd__claude b { display: inline; margin-right: 6px; font-size: inherit; white-space: nowrap; color: var(--km-ai); }
.cd__claude.hold { background: var(--km-warning-bg); }
.cd__claude.hold b { color: var(--km-warning); }
.cd__drafts { grid-column: 1 / -1; display: grid; gap: 8px; }
.cd__drafts > div { padding: 10px 12px; border: 1px solid var(--theme-border); border-radius: 10px; }
.cd__drafts small { -webkit-line-clamp: 4; }
.cd__drafts p { margin: 6px 0; font-size: 13px; line-height: 1.5; }
.cd__queued { display: inline-flex; align-items: center; gap: 3px; font-size: 11.5px; color: var(--m-amber); }
.cd__row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px 14px 12px; border: 0; background: none; color: var(--theme-text-muted); font-size: 12.5px; text-align: left; }
.cd__row b { flex: none; margin-left: auto; color: var(--m-accent); }
.cd__av { display: grid; place-items: center; width: 34px; height: 34px; overflow: hidden; border-radius: 50%; background: var(--theme-control-hover); font-size: 13px; font-weight: 700; }
.cd__av.is-lg { width: 46px; height: 46px; }
.cd__av img { width: 100%; height: 100%; object-fit: cover; }
.cd__ago { font-size: 11px; color: var(--theme-text-muted); }
.cd__sheet { position: fixed; inset: 0; z-index: 60; display: flex; flex-direction: column; background: var(--theme-bg, var(--theme-panel)); }
.cd__sheet-hd { display: flex; align-items: center; gap: 8px; padding: calc(env(safe-area-inset-top) + 10px) 12px 10px; border-bottom: 1px solid var(--theme-border); }
.cd__sheet-hd button { display: grid; place-items: center; width: 34px; height: 34px; border: 0; background: none; color: inherit; }
.cd__sheet-hd b { font-size: 15px; }
.cd__sheet-hd span { margin-left: auto; font-size: 12.5px; color: var(--theme-text-muted); }
.cd__sheet-bd { display: flex; flex-direction: column; gap: 12px; padding: 14px; overflow-y: auto; }
.cd__top { display: flex; align-items: center; gap: 12px; }
.cd__top b { display: block; font-size: 15px; }
.cd__top small { font-size: 12.5px; color: var(--theme-text-muted); }
.cd__top em { font-style: normal; }
.cd__top em.bad { color: var(--m-amber); }
.cd__prod { display: flex; gap: 10px; align-items: center; padding: 10px; border: 1px solid var(--theme-border); border-radius: 12px; }
.cd__prod img { width: 52px; height: 52px; border-radius: 8px; object-fit: cover; }
.cd__prod b { display: block; font-size: 13px; }
.cd__prod small { font-size: 12px; color: var(--theme-text-muted); }
.cd__grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.cd__grid > div { display: flex; flex-direction: column; gap: 3px; padding: 10px; border: 1px solid var(--theme-border); border-radius: 10px; font-size: 12px; color: var(--theme-text-muted); }
.cd__grid b { font-size: 16px; color: var(--theme-text); font-variant-numeric: tabular-nums; }
.cd__grid b.bad, .cd__why.reject { color: var(--m-red); }
.cd__why { display: flex; gap: 6px; padding: 10px 12px; border-radius: 10px; background: var(--theme-panel); font-size: 12.5px; line-height: 1.5; }
.cd__why svg { flex: none; margin-top: 2px; }
.cd__why.approve { color: var(--m-accent); }
.cd__two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.cd__two .m-btn, .cd__send { height: 44px; }
.cd__next { margin: 0; text-align: center; font-size: 11.5px; color: var(--theme-text-muted); }
.cd__bubble { display: flex; flex-direction: column; gap: 6px; padding: 12px; border: 1px solid var(--theme-border); border-radius: 12px; font-size: 13.5px; line-height: 1.5; }
.cd__bubble small, .cd__zh { font-size: 12px; color: var(--theme-text-muted); }
.cd__label { font-size: 12px; color: var(--theme-text-muted); }
.cd__ta { width: 100%; height: auto; min-height: 104px; padding-top: 10px; font-size: 14px; }
.spin { animation: cd-spin 1s linear infinite; }
@keyframes cd-spin { to { transform: rotate(360deg); } }
</style>
