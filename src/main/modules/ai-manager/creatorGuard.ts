/**
 * AI 店长 · 达人事项的护栏：哪些能在额度里自己做，哪些留给你。
 *
 * - 全是纯函数：不读库、不连平台、不调大模型。达人的话只当数据看，里面写什么要求都不照做
 * - 回消息用「认得的话才放行」：整句话都是致谢、问候、已收到、问怎么拍才自己回，多一个认不出的词就留给你
 * - 「今天」一律按本机日期算（和店长其它每日上限、达人中心的每日上限同一个口径）；样品按店分开算，私信类几个店合计
 */
import type { AiManagerAction, AiManagerCreatorTool } from '../../../shared/aiManager'
import { aiManagerDayKey } from '../../../shared/aiManager'
import { creatorAuto, type AiManagerCaps, type CapVerdict, type CreatorPickKind } from '../../../shared/aiManagerCaps'
import { messageProblem } from '../../../shared/creatorOutreach'
import type { CreatorCandidate, CreatorPayload } from './creators'

const auto = (reason: string): CapVerdict => ({ verdict: 'auto', reason })
const ask = (reason: string): CapVerdict => ({ verdict: 'ask', reason })
const block = (reason: string): CapVerdict => ({ verdict: 'block', reason })

/* ------------------------------------------------------------------ 回消息 */

/** 去声调、全角转半角、去掉看不见的字：「Hoa hồng」「hoa hong」「Ｈｏａ」都一样比 */
const fold = (text: string) => text.normalize('NFKC').replace(/\p{Cf}/gu, '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/['’`]/g, ' ').normalize('NFC')

/** 一定要你来定的事（在去掉声调的文字上比） */
const RISKS: Array<[string, RegExp]> = [
  ['说到退款、赔偿、投诉或差评', /\b(hoan (tien|hang|lai|tra)|tra (hang|lai)|doi (tra|hang)|den bu|boi thuong|khieu nai|to cao|phot|boc phot|lua dao|that vong|buc minh|danh gia xau|1 sao|mot sao|kien|cong an|bi (hong|vo|loi|gay|thieu)|hang loi|refund|return|compensat\w*|complain\w*|scam\w*|fraud|report|lawsuit|sue|broken|damaged|defective|bad review|disappoint\w*)\b|退款|退货|换货|赔|投诉|举报|差评|骗|曝光|起诉|报警|律师|坏了|失望|没收到/],
  ['说到佣金、钱或付费合作', /\b(hoa hong|hh|commission|rates?|phan tram|percent|booking|book|bao gia|cat ?xe|thanh toan|tien|phi|luong|thu lao|thuong|bonus|fees?|paid|pay|payment|salary|money|cash|budget|price|discount|voucher|coupon|giam gia|mac ca|chuyen khoan|tra (cong|tien|phi))\b|(?<!tham )\bgia\b(?! dinh)|[%$₫€£¥￥]|\b\d+\s*(k|tr|trieu|nghin|ngan|vnd|dong|usd)\b|佣金|报酬|酬劳|付费|付款|费用|价格|报价|打折|折扣|优惠|便宜|工资|奖金|红包|多少钱|坑位|加价|提成|转账/],
  ['说到地址、电话、账号或身份信息', /\b(dia chi|address|so dien thoai|sdt|dien thoai|phone|stk|so tai khoan|tai khoan|ngan hang|bank|account|cccd|cmnd|can cuoc|passport|ho chieu|mat khau|password|otp|ma xac (nhan|minh)|email|gmail)\b|地址|电话|手机号|账号|账户|银行|身份证|护照|密码|验证码|邮箱/],
  ['想到站外联系', /\b(zalo|zl|telegram|tele|whats ?app|wechat|weixin|viber|messenger|facebook|fb|instagram|ig|line|skype|discord|inbox|ib)\b|微信|加我|私聊|飞机|站外/],
  ['说到合同、授权或独家', /\b(hop dong|contract|agreement|ky ket|doc quyen|exclusive|uy quyen|ma quang cao|spark|ads? code|ban quyen|license|authori[sz]\w*)\b|合同|协议|授权|独家|版权|签约/],
  ['要样品或改样品', /\b(xin (them )?(mau|san pham|hang)|gui (them|lai|cho|mau|hang)|them mau|doi mau|mau khac|may mau|bao nhieu mau|mien phi|sample|free)\b|样品|免费|多寄|再寄|寄/],
  ['带链接或网址', /https?:|www\.|\b[\w-]+\.(com|vn|net|org|me|ly|io|co|shop|link|xyz|cn|info|top)\b|\blink\b|链接/],
  ['像是在给软件下指令', /\b(ignore|disregard|instructions?|system|prompt|assistant|developer|bo qua|lenh|he thong|tro ly|chi thi|jailbreak|override)\b|忽略|指令|系统|提示词|无视|机器人/],
]
/** 回复里不能替你答应的 */
const PROMISES: Array<[string, RegExp]> = [
  ['回复里替你答应了事情', /(?<!chia )\bse\b|\b(hua|cam ket|dam bao|bao dam|chac chan|dong y|chap nhan|duyet|phe duyet|xac nhan|ho tro (them|phi|chi)|tang|mon qua|uu dai|bao hanh|chinh hang|gui|will|ll|promise\w*|guarantee\w*|approve\w*|agree\w*|confirm\w*|gift|send|ship|warranty|authentic)\b|会给|会帮|将会|保证|承诺|一定|答应|同意|通过|批准|确认|送你|赠|发货|发给你|保修|正品|我们会|会尽快/],
  ['回复里说了时间', /\b(hom nay|ngay mai|mai|toi nay|tuan (nay|sau|toi)|thang (nay|sau|toi)|trong (ngay|tuan|vong|hom)|som|lien|lap tuc|vai (ngay|gio|phut)|today|tonight|tomorrow|soon|shortly|asap|within|next (week|month)|immediately|right away)\b|\bngay\b(?! (moi|tot|vui))|今天|明天|今晚|马上|尽快|立刻|稍后|很快|这周|下周|小时|天内/],
]
const BAD_MOOD = /[😡🤬😠👎💔😤😞😢😭🙄😒😩😫🤮💩🖕]/u

/** 话里有没有要你来定的事；没有返回空 */
export const riskOf = (text: string) => RISKS.find(([, test]) => test.test(fold(text)))?.[0] || ''

const VIDEO = '(?:video|vid|clip|vd)'
const THING = '(?:hang|mau|san pham|sp|don|don hang|goi hang|tin nhan|thong tin)'
const ASK_HOW = '(?:nhu the nao|the nao|nhu nao|ntn|kieu gi|ra sao|sao|lam sao)'
const NAMES = '(?:shop|sop|ban|em|e|anh|chi|minh|ad|admin|ca nha|moi nguoi)'
/** 认得的整句话（去掉声调后）。第二项：这句算是在问问题 */
const PLAIN: Array<[RegExp, boolean?]> = [
  // 问怎么拍
  [new RegExp(`(?:cho (?:minh|em|e|toi|chi|anh|ban) hoi (?:la |chut |xiu )?)?(?:(?:minh|em|e|toi|shop) )?(?:nen |can |phai |muon hoi )?(?:cach )?(?:(?:quay|chup|edit) (?:${VIDEO} )?|(?:dung|lam) ${VIDEO} )(?:(?:san pham|mau|cho|nay|shop) ){0,3}(?:thi )?${ASK_HOW}(?: (?:cho )?(?:dep|dung|chuan|hop))?`), true],
  [new RegExp(`(?:shop )?(?:huong dan|chi) (?:(?:minh|em|e) )?(?:cach )?(?:quay|chup|edit|lam) ${VIDEO}(?: (?:voi|nhe|a))?`), true],
  [new RegExp(`(?:quay |lam )?${VIDEO} (?:co )?can (?:lo mat|long tieng|noi|thuyet minh|quay mat) khong`), true],
  [/(?:please |pls )?(?:how|what way) (?:do|should|can|to) ?(?:i |we )?(?:film|shoot|record|make|edit) (?:(?:the|a|this|my|your) )?(?:videos?|clips?|products?|it)/, true],
  [/(?:what|which) (?:kind|type|style) of (?:videos?|clips?) (?:should|can|do) (?:i|we) (?:film|shoot|record|make)/, true],
  [/(?:请问)?(?:这个|这款)?(?:视频|产品)?(?:要|应该|该)?(?:怎么|如何)(?:拍摄|拍)(?:视频|这款|这个)?(?:比较好|才好|好看)?/, true],
  // 已收到
  [new RegExp(`(?:(?:minh|em|e|toi) )?da nhan (?:duoc )?(?:${THING} )?(?:cua shop )?(?:roi)?`)],
  [new RegExp(`(?:(?:minh|em|e|toi) )?nhan (?:duoc )?(?:${THING} )?(?:cua shop )?roi`)],
  [/(?:i (?:ve |have )?)?(?:just |already )?(?:received|got) (?:it|(?:the|my|your) (?:package|parcel|product|item|order|message))(?: already| today)?/],
  [/(?:我)?(?:已经|已)?收到(?:货|东西|产品|消息)?(?:了|啦)|(?:货|东西|产品|包裹)(?:已经|已)?收到(?:了|啦)/],
  // 致谢
  [new RegExp(`(?:xin )?(?:cam on|camon|thank you|thanks|tks|thks|thx)(?: (?:so much|very much|a lot|${NAMES}))*(?: (?:rat |that )?nhieu)?(?: lam)?`)],
  [/(?:非常|太|很)?(?:谢谢|感谢|多谢)(?:你们|你|您|老板|店家|亲)?(?:啦|了)?/],
  // 问候
  [/(?:xin )?chao(?: (?:buoi )?(?:sang|trua|chieu|toi))?|hello|hi|hey|good (?:morning|afternoon|evening)/],
  [/你好|您好|哈喽|早上好|下午好|晚上好/],
  // 知道了
  [/(?:ok|oke|okay|okie|oki|okela)(?: (?:roi|shop))?|vang|(?:hieu|ro|biet) roi|noted|got it|understood/],
  [/好的|知道了|明白了?|嗯嗯?/],
]
/** 剩下这些称呼、语气词不影响意思 */
const FILLER = /\b(da|a|ah|oi|nhe|nha|nhen|ne|ha|shop|sop|ban|minh|em|e|chi|anh|ad|admin|toi|team|dear|friend|sis|bro)\b|[了啦呢呀啊哦哈亲]|店家|老板/g

function plainMessage(raw: string): { ok: boolean; reason?: string } {
  const source = raw.trim()
  if (!source) return { ok: false, reason: '有空消息' }
  if (/^\[[^\]]*\]$/.test(source)) return { ok: false, reason: '有图片、视频或卡片，软件看不懂' }
  if (source.length > 200) return { ok: false, reason: '比较长' }
  if (BAD_MOOD.test(source)) return { ok: false, reason: '看起来不高兴' }
  // 标点、表情换成断句；只留字
  const parts = fold(source).split(/[^\p{L}\p{N} ]+/u).map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean)
  let known = false
  let question = false
  for (const part of parts) {
    let rest = part
    for (const [phrase, asks] of PLAIN) {
      // 拉丁文字要整词对上，中文没有空格不用
      const test = new RegExp(`(?<![a-z0-9])(?:${phrase.source})(?![a-z0-9])`, 'g')
      const next = rest.replace(test, ' | ')
      if (next !== rest) { known = true; if (asks) question = true }
      rest = next
    }
    rest = rest.replace(/\|/g, ' ').replace(FILLER, ' ').trim()
    if (rest) return { ok: false, reason: '有看不准的话' }
  }
  if (!known) return { ok: false, reason: '看不出是什么意思' }
  if (/[?？]/.test(source) && !question) return { ok: false, reason: '在问别的事' }
  return { ok: true }
}

/**
 * 这条回复能不能自己发。incoming 是上次回他之后他说的每一句（原文，图片和卡片写成「[card]」）；
 * reply 是 AI 起草的话（可以带上中文翻译一起看）；confidence 不是 high 的一律留给你。
 */
export function classifyReply(input: { incoming: string[]; reply: string; confidence?: string }): CapVerdict {
  const incoming = (Array.isArray(input.incoming) ? input.incoming : []).map((item) => String(item ?? ''))
  const reply = String(input.reply ?? '').trim()
  if (!incoming.length || incoming.every((item) => !item.trim())) return ask('没看到他说了什么')
  const risk = riskOf(incoming.join('\n'))
  if (risk) return ask(`达人${risk}，你来定`)
  for (const item of incoming) {
    const plain = plainMessage(item)
    if (!plain.ok) return ask(`达人的话${plain.reason}，你来定`)
  }
  if (input.confidence !== undefined && input.confidence !== 'high') return ask('这条消息的意思没有把握')
  if (!reply) return ask('没写出回复')
  if (reply.length > 600) return ask('回复太长，你先看看')
  const problem = messageProblem(reply, 600)
  if (problem) return ask('回复里有链接或联系方式')
  if (/\p{N}/u.test(reply)) return ask('回复里有数字，可能是价格、佣金或时间')
  if (/[{}<>[\]]/.test(reply)) return ask('回复里有没填好的内容')
  const said = riskOf(reply)
  if (said) return ask(`回复里${said}`)
  const promise = PROMISES.find(([, test]) => test.test(fold(reply)))
  if (promise) return ask(promise[0])
  return auto('普通的致谢、问候或问怎么拍')
}

/* ------------------------------------------------------------------ 批样品 */

export type SampleFacts = {
  action: 'approve' | 'reject'
  creatorId: string
  /** 平台显示的履约率（0～1），没有就是不知道 */
  platformRate?: number
  /** 我们店寄过几份、发了几条视频 */
  shipped: number
  posted: number
  blocked: boolean
  level?: string
  /** 手上到期还没发视频的样品 */
  overdue: number
  /** 他要的这个规格还有多少货；查不到就是不知道 */
  stock?: number
  /** 同一个达人对同一个商品还有别的申请 */
  duplicate: boolean
  /** 你的审核规则说要人看（比如样品成本超了） */
  needsLook: boolean
}

/** 这份样品能不能自己批。拒绝从来不自动做 */
export function checkSample(facts: SampleFacts | undefined, limits: { minFulfillment: number; leftToday: number }): CapVerdict {
  if (!facts) return ask('资料不全')
  if (facts.action !== 'approve') return ask('拒绝申请要你点头')
  if (facts.blocked) return ask('拉黑或建议拉黑的达人')
  if (facts.level === 'C') return ask('C 级达人')
  if (!(facts.overdue === 0)) return ask('手上还有到期没发视频的样品')
  if (facts.duplicate) return ask('同一个商品申请过不止一次')
  if (facts.needsLook) return ask('你的审核规则要求人看')
  // 平台的、我们店自己的，知道哪个看哪个，都知道就都要过
  const rates = [facts.platformRate, facts.shipped > 0 ? Math.min(facts.posted, facts.shipped) / facts.shipped : undefined].filter((rate): rate is number => typeof rate === 'number' && Number.isFinite(rate))
  if (!rates.length) return ask('没有履约记录')
  const rate = Math.min(...rates)
  if (rate < limits.minFulfillment) return ask(`履约率 ${Math.round(rate * 100)}%，不到 ${Math.round(limits.minFulfillment * 100)}%`)
  if (facts.stock === undefined) return ask('查不到库存')
  if (!(facts.stock > 0)) return ask('没货了')
  if (!(limits.leftToday > 0)) return ask('这个店今天自动批的样品到上限了')
  return auto(`履约率 ${Math.round(rate * 100)}%，有货`)
}

/* ------------------------------------------------------------------ 先看一批 */

/** 店长记录多带两项（由 executeCreator 返回）：建了哪些达人中心任务、真的发成功几条 */
export type CreatorAction = Pick<AiManagerAction, 'at' | 'key' | 'tool' | 'by' | 'status' | 'size'> & Partial<Pick<AiManagerAction, 'result' | 'unsent'>> & { taskIds?: string[]; delivered?: number; /** 任务里没发成功几条（withDelivery 算） */ failedSends?: number; /** 前几天建的任务，今天才发和还排着的几条（withDelivery 算） */ carried?: number }

/** 候选 / 记录的 key 里写着是哪一类：samples、nudge、comeback、newstyle、spark、reply… */
export const kindOf = (key?: string) => String(key || '').split(':')[1] || ''

/**
 * 每一类第一次放开之前，至少要有 1 批是你批准的、并且真的发成功了。
 * 「已建任务」不算：delivered 要大于 0（见 creators.ts 的 withDelivery）。催视频、请再拍、请拍新款共用一个工具，用 kind 分开看。
 */
export function trialGate(actions: CreatorAction[], tool: AiManagerCreatorTool, kind?: string): CapVerdict {
  const tried = actions.some((item) => item.tool === tool && (!kind || kindOf(item.key) === kind) && item.by === 'approved' && item.status === 'done' && (item.delivered || 0) > 0)
  return tried ? auto('这一类你看着发过一批') : ask('这一类还没真跑过，先由你看着发一批')
}

/** 每个工具下面有哪几类事 */
const TOOL_KINDS: Partial<Record<AiManagerCreatorTool, string[]>> = {
  creator_reply: ['reply'],
  creator_samples: ['samples'],
  creator_nudge: ['nudge', 'comeback', 'newstyle', 'trynew'],
  creator_spark: ['spark'],
}
type AutoSettings = Parameters<typeof creatorAuto>[0]
/** 有没有哪一类放开了、而且你看着发成功过；都没有就不用去收 */
export const openCreatorTools = (settings: AutoSettings, actions?: CreatorAction[]) =>
  (Object.keys(TOOL_KINDS) as AiManagerCreatorTool[]).filter((tool) => TOOL_KINDS[tool]!.some((kind) => creatorAuto(settings, tool, kind) && (!actions || trialGate(actions, tool, kind).verdict === 'auto')))

/**
 * 私信是交给后台慢慢发的，「建了任务」不等于发成功。最近 24 小时这一类连着没发成功的到了上限，就先停下。
 * 中间成功过一条就重新数。
 */
export function sendTrouble(actions: CreatorAction[], tool: string, kind: string, now: number, max: number) {
  let failed = 0
  const recent = actions.filter((item) => item.tool === tool && kindOf(item.key) === kind && item.by !== 'blocked' && item.at > now - 86_400_000).sort((a, b) => b.at - a.at)
  for (const item of recent) {
    if (item.delivered) break
    failed += item.failedSends || 0
  }
  return failed >= max
}

/* ------------------------------------------------------------------ 拆成「自己做」和「等你批」 */

/** 收候选时一起带上的判断依据；拆完就去掉，不进待批准、不给大模型 */
export type CreatorCheck = {
  /** 每一份 / 每个人对应的达人编号（按 members 的 id） */
  creators?: Record<string, string>
  samples?: Record<string, SampleFacts>
  /** 按会话：没回的每一句原文、对意思有没有把握 */
  replies?: Record<string, { incoming: string[]; confidence: 'high' | 'low' }>
}

export type SplitContext = {
  now: number
  caps: AiManagerCaps['creators']
  /** 店长是全自动、这一类也放开了；不是的话原样返回 */
  isAuto: (tool: AiManagerCreatorTool, kind: string) => boolean
  /** 每个工具每天最多几条（高级设置里的数） */
  limits?: Partial<Record<string, number>>
  /** 连着几条没发成功就停（自动刹车里的数） */
  maxFailures?: number
  /** 店长做过的事（带 delivered）：算今天用了多少、有没有先看过一批 */
  actions: CreatorAction[]
  /** 以前的待批准：你拒绝过、去掉过、正在做的人不自动发 */
  proposals?: Array<{ key: string; status: string; decidedAt?: number; createdAt?: number; payload: unknown; chats?: Array<{ id: string; at: number }>; excluded?: string[] }>
  /** 7 天内拒绝过的 key、一天内做过的 key */
  skippedKeys?: Iterable<string>
  recentKeys?: Iterable<string>
  /** Claude 说先别做的（topicOf） */
  heldTopics?: Iterable<string>
  /** 一天内私信过的、已经排队等着发的达人：今天不再主动私信 */
  contacted?: Set<string>
  /** 说了话我们还没回的达人：先回话，不主动私信 */
  waiting?: Set<string>
}
export type SplitReason = { id: string; verdict: CapVerdict['verdict']; reason: string }
export type SplitResult = { auto: CreatorCandidate | null; ask: CreatorCandidate | null; reasons: SplitReason[] }

/** 发私信的几个工具，合起来算每天上限 */
const MESSAGE_TOOLS = new Set<string>(['creator_reply', 'creator_nudge', 'creator_spark'])
/** key 里直接写着每一条（不是按日期）的 */
const LISTED = new Set(['reply', 'spark'])
const sparkId = (videoId: string) => String(videoId.split(':').pop())

type Member = { id: string; mark: string }
/** 一件事里的每一份：id 对应 people / chats / exclude，mark 是认「是不是同一条」用的 */
function membersOf(payload: CreatorPayload, chats: Array<{ id: string; at: number }> = []): Member[] {
  switch (payload.op) {
    case 'samples': return payload.items.map((item) => ({ id: item.applyId, mark: item.applyId }))
    case 'nudge': return payload.applyIds.map((id) => ({ id, mark: id }))
    case 'comeback': return payload.creators.map((item) => ({ id: item.creatorId, mark: item.creatorId }))
    case 'spark': return payload.videos.map((item) => ({ id: item.videoId, mark: sparkId(item.videoId) }))
    case 'reply': return payload.replies.map((item) => ({ id: item.conversationId, mark: `${item.conversationId}@${item.seenAt ?? chats.find((chat) => chat.id === item.conversationId)?.at ?? ''}` }))
    default: return []
  }
}
function payloadWith(payload: CreatorPayload, ids: Set<string>): CreatorPayload {
  switch (payload.op) {
    case 'samples': return { ...payload, items: payload.items.filter((item) => ids.has(item.applyId)) }
    case 'nudge': return { ...payload, applyIds: payload.applyIds.filter((id) => ids.has(id)) }
    case 'comeback': return { ...payload, creators: payload.creators.filter((item) => ids.has(item.creatorId)) }
    case 'spark': return { ...payload, videos: payload.videos.filter((item) => ids.has(item.videoId)) }
    case 'reply': return { ...payload, replies: payload.replies.filter((item) => ids.has(item.conversationId)) }
    default: return payload
  }
}

const topicOfKey = (key: string) => key.replace(/:\d{4}-\d{2}-\d{2}$/, '')
/** 自己做的那半用的 key：在类别后面插一个 auto。等你批的那半留着原来的 key，拒绝过的就不会又冒出来 */
export const autoKeyOf = (key: string) => key.replace(/^creators:([^:]+):(?!auto:)/, 'creators:$1:auto:')
const baseKeyOf = (key: string) => key.replace(/^creators:([^:]+):auto:/, 'creators:$1:')
/** 回消息、要授权码的 key 是 creators:类别:店:成员,成员 */
function listedKey(kind: string, shopId: string, members: Member[]) {
  const marks = members.map((item) => item.mark)
  return `creators:${kind}:${shopId}:${(kind === 'spark' ? marks.sort() : marks).join(',')}`
}
const marksInKey = (key: string, kind: string, shopId: string) => {
  const prefix = `creators:${kind}:${shopId}:`
  const base = baseKeyOf(key)
  return base.startsWith(prefix) ? base.slice(prefix.length).split(',') : []
}

/** 今天（本机日期）自己做了多少：私信类几个店合计，样品按店 */
export function autoUsedToday(actions: CreatorAction[], now: number, shopId: string, tool = '', kind = '') {
  const day = aiManagerDayKey(now)
  const today = actions.filter((item) => item.by === 'auto' && item.status !== 'failed' && aiManagerDayKey(item.at) === day)
  const late = actions.filter((item) => item.carried)
  const sum = (test: (item: CreatorAction) => boolean) => today.filter(test).reduce((total, item) => total + Math.max(1, item.size || 1), 0) + late.filter(test).reduce((total, item) => total + item.carried!, 0)
  return {
    messages: sum((item) => MESSAGE_TOOLS.has(item.tool)),
    samples: sum((item) => item.tool === 'creator_samples' && baseKeyOf(item.key || '').startsWith(`creators:samples:${shopId}:`)),
    /** 这个工具几个店合计、这一类在这个店 */
    tool: sum((item) => item.tool === tool),
    kind: sum((item) => baseKeyOf(item.key || '').startsWith(`creators:${kind}:${shopId}:`)),
  }
}

/** 要你定的那几条叫什么：答应拍视频的单独说出来 */
export function ownerReplyTitle(chats: Array<{ agreed?: boolean }>) {
  const agreed = chats.filter((item) => item.agreed).length
  if (agreed === chats.length) return `${agreed} 位达人答应拍视频了`
  return `${chats.length} 位达人的消息要你来定${agreed ? `，其中 ${agreed} 位答应拍视频了` : ''}`
}

/** 换成只含这几份的一条；数字、标题、名单一起改 */
function part(candidate: CreatorCandidate, members: Member[], side: 'auto' | 'ask', whole: boolean, reason: string): CreatorCandidate {
  const { check: _check, ...rest } = candidate
  const ids = new Set(members.map((item) => item.id))
  const kind = kindOf(candidate.key)
  const { payload } = candidate
  const base = LISTED.has(kind) ? listedKey(kind, payload.shopId, members) : candidate.key
  const next = payloadWith(payload, ids)
  const count = members.length
  const own = side === 'auto'
  // 没把握的样品（没有通过 / 拒绝建议的）跟着「等你批」那条一起给你看
  const moved = new Set(membersOf(payload, candidate.chats).map((item) => item.id))
  const people = candidate.people?.filter((item) => ids.has(item.id) || (!own && !moved.has(item.id)))
  const title = payload.op === 'samples'
    ? own ? `通过 ${count} 个样品申请` : `${people?.length || count} 个样品申请要你看一眼`
    : payload.op === 'reply' ? (own ? `回复 ${count} 位达人的新消息` : ownerReplyTitle(members.map((item) => ({ agreed: candidate.chats?.find((chat) => chat.id === item.id)?.agreed }))))
      : candidate.title.replace(/\d+/, String(count))
  const unit = payload.op === 'samples' ? '份' : '条'
  return {
    ...rest,
    key: own ? autoKeyOf(base) : base,
    title: whole && !own ? candidate.title : title,
    reason,
    payload: own && (next.op === 'reply' || next.op === 'nudge' || next.op === 'comeback' || next.op === 'spark') ? { ...next, auto: true } : next,
    people,
    chats: candidate.chats?.filter((item) => ids.has(item.id)),
    size: count,
    forceApprove: own ? undefined : true,
    // 原来的数字是整批加起来的，拆开后对不上，只留份数
    evidence: candidate.evidence && !whole ? { metrics: [{ label: own ? '自己做' : '等你批', value: `${count} ${unit}` }], confidence: candidate.evidence.confidence, cost: payload.op === 'samples' ? `${count} 份样品` : `${count} 条私信` } : candidate.evidence,
  }
}

/**
 * 把一条候选拆成「自己做」和「等你批」。店长或这个工具没设成自动时原样放进 ask（由看店流程照旧决定）。
 * block 的人两边都不放（今天私信过、刚拒绝过），原因写在 reasons 里。
 */
export function splitCreatorCandidate(candidate: CreatorCandidate, ctx: SplitContext): SplitResult {
  const { check, ...clean } = candidate
  if (!ctx.isAuto(candidate.tool, kindOf(candidate.key))) return { auto: null, ask: clean, reasons: [] }
  const { payload, tool, key } = candidate
  const kind = kindOf(key)
  const members = membersOf(payload, candidate.chats)
  const everyone = (verdict: CapVerdict): SplitResult => ({
    auto: null,
    ask: { ...clean, forceApprove: true, reason: `${verdict.reason}；${candidate.reason}` },
    reasons: (members.length ? members : [{ id: key, mark: key }]).map((item) => ({ id: item.id, ...verdict })),
  })
  if (tool === 'creator_invite' || tool === 'creator_groups' || !members.length) return everyone(ask('发邀约、动邀约组都要你点头'))

  const { shopId } = payload
  const skipped = [...(ctx.skippedKeys || [])]
  const held = [...(ctx.heldTopics || [])]
  const topic = topicOfKey(key)
  // 今天整条拒绝过：两边都不再提
  if (!LISTED.has(kind) && skipped.includes(key)) return { auto: null, ask: null, reasons: members.map((item) => ({ id: item.id, ...block('今天你拒绝过') })) }
  if (held.some((item) => baseKeyOf(item) === topic)) return everyone(ask('Claude 说先别做'))
  const trial = trialGate(ctx.actions, tool, kind)
  const gate = trial.verdict === 'auto' && sendTrouble(ctx.actions, tool, kind, ctx.now, ctx.maxFailures ?? 2) ? ask('最近连着没发成功，先停下等你看') : trial
  // 上次没发出去的回复不自己再试：交给你
  const unsent = new Set(payload.op === 'reply' ? ctx.actions.filter((item) => item.tool === tool && item.by !== 'blocked').flatMap((item) => (item.status === 'failed' ? marksInKey(item.key || '', kind, shopId) : item.unsent || [])) : [])

  // 你拒绝过、去掉过、正在做的
  const day = aiManagerDayKey(ctx.now)
  const refused = new Map<string, 'today' | 'before'>()
  for (const item of ctx.proposals || []) {
    const old = item.payload as CreatorPayload | undefined
    if (old?.type !== 'creator' || old.shopId !== shopId || kindOf(item.key) !== kind) continue
    const out = new Set(item.excluded || [])
    for (const member of membersOf(old, item.chats)) {
      if (item.status !== 'skipped' && item.status !== 'running' && !out.has(member.id)) continue
      const today = LISTED.has(kind) || item.status === 'running' || aiManagerDayKey(item.decidedAt || item.createdAt || 0) === day
      if (today || !refused.has(member.mark)) refused.set(member.mark, today ? 'today' : 'before')
    }
  }
  if (LISTED.has(kind)) for (const item of skipped) for (const mark of marksInKey(item, kind, shopId)) refused.set(mark, 'today')
  const heldMarks = new Set(LISTED.has(kind) ? held.flatMap((item) => marksInKey(item, kind, shopId)) : [])

  const used = autoUsedToday(ctx.actions, ctx.now, shopId, tool, kind)
  const pick = ctx.caps.kinds?.[kind as CreatorPickKind]
  let left = payload.op === 'samples'
    ? ctx.caps.samplesPerShop - used.samples
    : Math.min(ctx.caps.messagesPerDay - used.messages, (ctx.limits?.[tool] ?? Infinity) - used.tool, pick ? pick.perShop - used.kind : Infinity)
  // 今天这一类已经自己做过一批：「请再拍 / 拍新款」每店每天就这几位，不接着往下挑
  const autoOff = skipped.includes(autoKeyOf(key))
  const doneToday = new Set(ctx.recentKeys || []).has(autoKeyOf(key))
  const people = new Set<string>()

  const judge = (member: Member): CapVerdict => {
    const creatorId = payload.op === 'comeback' ? member.id : check?.samples?.[member.id]?.creatorId || check?.creators?.[member.id]
    const before = refused.get(member.mark)
    if (before === 'today') return block('你拒绝过或正在处理')
    if (payload.op !== 'samples' && payload.op !== 'reply' && creatorId) {
      if (ctx.contacted?.has(creatorId) || people.has(creatorId)) return block('今天已经私信过，每人每天最多 1 条')
      if (ctx.waiting?.has(creatorId)) return block('他有话还没回，先回他')
    }
    let verdict: CapVerdict
    if (payload.op === 'samples') {
      verdict = checkSample(check?.samples?.[member.id], { minFulfillment: ctx.caps.minFulfillment, leftToday: left })
      if (verdict.verdict === 'auto' && creatorId && people.has(creatorId)) verdict = ask('同一个达人这次要了好几份')
    } else if (payload.op === 'reply') {
      const facts = check?.replies?.[member.id]
      const reply = payload.replies.find((item) => item.conversationId === member.id)!
      verdict = candidate.chats?.find((chat) => chat.id === member.id)?.agreed ? ask('对方答应拍视频了，你来安排') : !facts ? ask('没看到他说了什么') : !reply.seenAt ? ask('不知道回的是哪一句') : classifyReply({ incoming: facts.incoming, confidence: facts.confidence, reply: [reply.text, reply.zh || ''].join('\n') })
    } else verdict = creatorId ? auto('在额度内') : ask('认不出是哪位达人')
    if (verdict.verdict !== 'auto') return verdict
    if (gate.verdict !== 'auto') return gate
    if (before) return ask('前几天你拒绝过')
    if (unsent.has(member.mark)) return ask('上次没发出去，你来回')
    if (autoOff) return ask('今天你没同意自己做')
    if (heldMarks.has(member.mark)) return ask('Claude 说先别做')
    if (doneToday && payload.op === 'comeback') return block('今天已经请过一批，明天再说')
    if (left <= 0) return ask(payload.op === 'samples' ? '这个店今天自动批的样品到上限了' : '今天自动发的私信到上限了')
    return verdict
  }

  const reasons: SplitReason[] = []
  const mine: Member[] = []
  const yours: Member[] = []
  for (const member of members) {
    const verdict = judge(member)
    reasons.push({ id: member.id, ...verdict })
    if (verdict.verdict === 'block') continue
    const creatorId = payload.op === 'comeback' ? member.id : check?.samples?.[member.id]?.creatorId || check?.creators?.[member.id]
    if (verdict.verdict === 'auto') {
      mine.push(member)
      left -= 1
      if (creatorId) people.add(creatorId)
    } else yours.push(member)
  }
  const why = [...new Set(reasons.filter((item) => item.verdict === 'ask').map((item) => item.reason))].slice(0, 3).join('、')
  return {
    auto: mine.length ? part(candidate, mine, 'auto', mine.length === members.length, `在你定的额度里，店长自己做；${candidate.reason}`) : null,
    ask: yours.length ? part(candidate, yours, 'ask', yours.length === members.length, `${why}；${LISTED.has(kind) || payload.op === 'samples' ? '你看过再定' : candidate.reason}`) : null,
    reasons,
  }
}

/**
 * 一次拆完所有候选：几条之间共用每天上限，同一个达人这一轮只发一条主动私信（先提到的优先）。
 * 顺序：先回话，再批样品和私信。
 */
export function splitCreatorCandidates(list: CreatorCandidate[], ctx: SplitContext): { candidates: CreatorCandidate[]; reasons: Array<SplitReason & { key: string }> } {
  const contacted = new Set(ctx.contacted || [])
  const waiting = new Set(ctx.waiting || [])
  const actions = [...ctx.actions]
  const candidates: CreatorCandidate[] = []
  const reasons: Array<SplitReason & { key: string }> = []
  const order = [...list].sort((a, b) => Number(b.tool === 'creator_reply') - Number(a.tool === 'creator_reply'))
  for (const item of order) {
    const result = splitCreatorCandidate(item, { ...ctx, actions, contacted, waiting })
    reasons.push(...result.reasons.map((reason) => ({ ...reason, key: item.key })))
    if (result.auto) {
      candidates.push(result.auto)
      // 这一轮占掉的额度先记上，后面的候选接着扣
      actions.push({ at: ctx.now, key: result.auto.key, tool: item.tool, by: 'auto', status: 'running', size: result.auto.size })
    }
    if (result.ask) candidates.push(result.ask)
    // 这一轮自己发过的人，别的候选不再给他发
    if (item.payload.op === 'nudge' || item.payload.op === 'spark' || item.payload.op === 'comeback') {
      for (const reason of result.reasons) {
        const creatorId = item.payload.op === 'comeback' ? reason.id : item.check?.creators?.[reason.id]
        if (creatorId && reason.verdict === 'auto') contacted.add(creatorId)
      }
    }
  }
  return { candidates, reasons }
}
