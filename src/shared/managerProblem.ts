/**
 * AI 店长没做成的原因 → 店主看得懂的话。主进程写中文，界面按 key 取 8 种语言（aiManager.problem.*，中文要和这里一样，有测试对着）。
 */
type Problem = { key: string; test: RegExp; zh: string; /** 网络这类自己会好的：后来同一类事做成了，就不用再提醒 */ passing?: boolean }

// 「网络断断续续」是视频下载那边自己试过几次以后说的
const OFFLINE = '网络断断续续|fetch failed|ECONN\\w+|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up'
/** 从上往下认，先认到哪条算哪条 */
export const MANAGER_PROBLEMS: Problem[] = [
  // 点了发送以后才出的错，后面会带着别的代码，要最先认
  { key: 'unsure', test: /INBOX_SEND_UNSURE|OUTREACH_DM_UNSURE/, zh: '点了发送，但没看到消息出现，可能已经发出去了；先去聊天里看一眼，别直接重发' },
  { key: 'inviteUnsure', test: /OUTREACH_INVITE_UNSURE/, zh: '邀约可能已经发出去了，平台上没核对清楚；先去平台的定向邀约里看一眼，别直接重发' },
  { key: 'videoOffline', test: new RegExp(`参考视频没下载下来.*(${OFFLINE})`), zh: '网络断过，参考视频没下载下来；店长下次看店会再安排，不用管', passing: true },
  { key: 'renderOffline', test: new RegExp(`没有一条视频合格.*(${OFFLINE})`), zh: '出视频时网络断了，没做成；店长下次看店会再安排，不用管', passing: true },
  { key: 'newMessage', test: /INBOX_NEW_MESSAGE/, zh: '对方又发了新消息，要重新看过再回' },
  { key: 'alreadyReplied', test: /INBOX_ALREADY_REPLIED/, zh: '已经回过了' },
  { key: 'chinese', test: /INBOX_CHINESE_TEXT/, zh: '这是中文，达人看不懂；先翻译再发' },
  { key: 'checkFirst', test: /INBOX_CHECK_FIRST/, zh: '上一条还没确认发没发出去，过一分钟再试' },
  { key: 'alreadySent', test: /INBOX_ALREADY_SENT/, zh: '这句其实已经发出去了，没有重发' },
  { key: 'notChecked', test: /INBOX_NOT_CHECKED/, zh: '没读到聊天，不敢发' },
  { key: 'wrongChat', test: /(INBOX|OUTREACH_DM)_WRONG_CHAT/, zh: '聊天页打开的不是这位达人，重新找了一次还不对，没有发；你去收件箱里回' },
  { key: 'limit', test: /INBOX_LIMIT|OUTREACH_DM_LIMIT/, zh: '平台现在不让发，先停下，晚点再试' },
  { key: 'covered', test: /(INBOX|OUTREACH_DM)_COVERED/, zh: '聊天页被平台弹窗盖住了，没有发出去；点「去后台看」关掉弹窗再试' },
  { key: 'needsOwner', test: /INBOX_NEEDS_OWNER/, zh: '聊天里有要你定的事，留给你回' },
  { key: 'noChat', test: /INBOX_NO_CONVERSATION|OUTREACH_DM_NO_CHAT_BUTTON/, zh: '没找到和这位达人的聊天，没有发；去收件箱刷新一下再回' },
  { key: 'noEditor', test: /(INBOX|OUTREACH_DM)_NO_EDITOR/, zh: '和这位达人的聊天现在不能发消息，没有发' },
  { key: 'notSent', test: /(INBOX|OUTREACH_DM)_(NO_SEND_BUTTON|TYPE_FAILED|NOT_SENT)/, zh: '消息没有发出去，你去收件箱里回' },
  { key: 'verify', test: /(OUTREACH|MARKET|CREATOR_HUB)_VERIFY/, zh: '平台要拖滑块验证，已经停下；去达人中心打开店铺后台，拖完再试' },
  { key: 'login', test: /LOGIN_EXPIRED/, zh: '这个店的登录过期了，去达人中心重新登录' },
  { key: 'page', test: /OUTREACH_PAGE_|OUTREACH_BAD_JSON|INBOX_(NO_LIST|FAILED)/, zh: '平台页面没打开，没有做；晚点再试' },
  { key: 'nobody', test: /OUTREACH_NOBODY_LEFT/, zh: '选中的人最近都联系过，或者到了上限，没有可以发的' },
  { key: 'interrupted', test: /External execution status must be reconciled/, zh: '上次做到一半断了，要先核对平台上做没做' },
  { key: 'offline', test: new RegExp(OFFLINE), zh: '网络断了一下，没做成；网络好了再试', passing: true },
  { key: 'unknown', test: /^(Error: )?[A-Z][A-Z0-9]*(_[A-Z0-9]+)+(:|$)/, zh: '没做成，原因没认出来；去对应页面看一眼' },
]

const find = (text?: string) => {
  const value = String(text || '')
  return value ? MANAGER_PROBLEMS.find((item) => item.zh === value) || MANAGER_PROBLEMS.find((item) => item.test.test(value)) : undefined
}
export const problemKey = (text?: string) => find(text)?.key
export const problemPasses = (text?: string) => Boolean(find(text)?.passing)
/** 认得的换成大白话，认不得的原样 */
export const plainProblem = (text: string) => find(text)?.zh || text
/** 只说发生了什么，不带后面「怎么办」 */
export const shortProblem = (text: string) => find(text)?.zh.split('；')[0] || text
/** 「照某条视频出片」这类事：标题里是一长串视频编号，换成款号。key 是 aiManager.digest.work.* */
export function videoWork(item: { key?: string; title: string }, productOf: (key: string) => string | undefined = () => undefined): { key: string; values?: { product: string } } | null {
  const kind = item.key?.match(/^autopilot:(replenish|scale_winner|more_content):/)?.[1]
  if (!kind) return null
  const product = item.title.match(/给「([^」]+)」/)?.[1] || productOf(item.key!)
  if (!product || /^\d{12,25}$/.test(product)) return { key: 'winnerAny' }
  return { key: kind !== 'scale_winner' ? 'more' : /出一条$/.test(item.title) ? 'one' : 'winner', values: { product } }
}
/** 别的标题里夹着的视频编号，店主看不懂 */
export const hideVideoIds = (text: string) => text.replace(/「\d{12,25}」/g, '这条视频')
/** 「最近连续 3 次没做成（原因）」：只换括号里的 */
export const plainPauseReason = (text: string) => text.replace(/（(.+)）$/, (_, inner: string) => `（${shortProblem(inner)}）`)
