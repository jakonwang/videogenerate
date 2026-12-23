/**
 * 看懂店主在手机上打的字。固定规则，不用 AI。
 * 原则：整句就是「同意」才算同意；带条件、带疑问、又同意又拒绝的一律当没看懂，让店主再说一次。
 */
import type { ParsedText, TextIntent } from './types'

const APPROVE = new Set(['同意', '通过', '批准', '同意通过', '可以', '可以的', '行', '好', '好的', 'ok', 'okay'])
const LIST = new Set(['待办', '列表', '清单', '待审批', '待审核', '待处理', '有什么', '还有什么', '有哪些', '还有哪些', '有什么要批的', '有什么要审的', '有什么要处理的', '有什么待办'])

/** 后面可以直接跟原因：「退回重拍」 */
const REJECT_OPEN = ['拒绝', '退回', '打回', '驳回', '重做']
/** 后面要隔开才算原因：「不行，太大了」；「不行就算了」不算 */
const REJECT_CLOSED = [
  '不同意', '不通过', '不批准', '不批', '不可以', '不可以的', '不行', '不行的', '不行不行', '不要', '不要了', '不要不要',
  '不要发', '不要发了', '别发', '别发了', '不发', '不发了', '不要这个', '不要这条', '不同意这个', '不同意这条', '不通过这个', '不通过这条', 'no', '2',
]
const HEADS = [...REJECT_OPEN, ...REJECT_CLOSED].sort((a, b) => b.length - a.length)

const QUESTION = /[?]|吗|嘛|[呢么]$|(?<!不)行不行|可不可以|能不能|好不好|要不要|是不是|是否|同不同意|没有$/
const CONDITION = /如果|要是|假如|除非|的话|否则|等.{0,8}再|先别|再说|算了|点错|发错|打错/
/** 直接连着写时，这些开头说明不是在拒绝：「重做好了」「退回原因」「拒绝不了」 */
const NOT_A_REASON = /^(?:不了|不掉|好|完|过|的|就|率|原因|理由|没|是|到|后|前|之|以后|再)/
const APPROVE_INSIDE = /同意|批准|通过|照发|照办|发吧|可以(?!再|换|改|更|重|大|小|调|加|减|去)|日常|\bok\b|还是(?:发|要|行|好)/i
const NEGATED_APPROVE = /(?:不能|没有|没法|不|没|未|别)(?:同意|批准|通过|可以)/g

/** 4 位短编号：数字和大写字母，去掉容易看错的 0 O 1 I L */
const ID = '[2-9A-HJKMNP-Z]{4}'
const ID_MARK = '(?:编号\\s*:?\\s*#?|#)\\s*'
const ID_START = new RegExp(`^(?:${ID_MARK})?(${ID})(?![A-Z0-9])`, 'i')
const ID_END = new RegExp(`(?<![A-Z0-9#])(${ID_MARK})?(${ID})$`, 'i')

const EDGE = /^[\s,.。!、;:~]+|[\s,.。!、;:~]+$/g
const trimEdge = (text: string): string => text.replace(EDGE, '')
/** 汉字之间的空格不算数：「同 意」=「同意」 */
const joinHan = (text: string): string => text.replace(/([\u4e00-\u9fff])[ \t]+(?=[\u4e00-\u9fff])/g, '$1')

/** 原因是给人看的，汉字后面的标点还原成全角 */
const fullWidth = (text: string): string => text.replace(/(?<=[\u4e00-\u9fff])[,!:;]/g, (mark) => String.fromCharCode(mark.charCodeAt(0) + 0xfee0))

/** 全角变半角，看不见的字符去掉 */
function normalize(text: string): string {
  return String(text ?? '')
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(/[\uff01-\uff5e]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[\u3000\u00a0\r\t]/g, ' ')
    .replace(/～/g, '~')
    .trim()
}

function takeId(text: string): { shortId?: string; rest: string } {
  const start = ID_START.exec(text)
  if (start) return { shortId: start[1].toUpperCase(), rest: text.slice(start[0].length) }
  const tail = text.replace(/[\s,.。!、;:~]+$/, '')
  const end = ID_END.exec(tail)
  if (end) {
    const rest = tail.slice(0, end.index)
    // 「价格要2999」这种连着写的不是编号；「拒绝2999」「同意A3K7」是
    const bare = !end[1] && !/[\s,.。!、;:]$/.test(rest)
    const mixed = /\d/.test(end[2]) && /[A-Z]/i.test(end[2])
    if (!bare || mixed || isPhrase(rest)) return { shortId: end[2].toUpperCase(), rest }
  }
  // 「拒绝 A3K7 太大了」：编号紧跟在拒绝后面
  const head = matchHead(text)
  if (head) {
    const after = text.slice(head.length).replace(/^[\s,.。!、;:]+/, '')
    const middle = ID_START.exec(after)
    if (middle) return { shortId: middle[1].toUpperCase(), rest: `${head} ${after.slice(middle[0].length)}` }
  }
  return { rest: text }
}

function isPhrase(text: string): boolean {
  const value = joinHan(trimEdge(text)).toLowerCase()
  return value === '1' || APPROVE.has(value) || LIST.has(value) || HEADS.includes(value)
}

function matchHead(text: string): string | undefined {
  const lower = text.toLowerCase()
  return HEADS.find((head) => {
    if (!lower.startsWith(head)) return false
    const next = lower.slice(head.length)
    return REJECT_OPEN.includes(head) || !next || /^[\s,.。!、;:~]/.test(next)
  })
}

function isApprove(text: string): boolean {
  // 省略号是在犹豫，不算同意
  if (/\.{2,}|。{2,}|…/.test(text)) return false
  const value = joinHan(text).toLowerCase().replace(/[\s,.。!、;~]+$/, '')
  if (value === '1') return true
  const parts = value.split(/[\n,.。!、;~]+/).map((part) => part.trim())
  return parts.every((part) => APPROVE.has(part))
}

function readReject(text: string): TextIntent | undefined {
  let source = text
  let head = matchHead(source)
  if (!head) {
    // 「不 同意」「拒 绝」
    source = joinHan(text)
    head = matchHead(source)
  }
  if (!head) return undefined
  const after = source.slice(head.length)
  const attached = !!after && !/^[\s,.。!、;:~]/.test(after)
  const note = trimEdge(after)
  if (!note || /^[了吧啊呀]+$/.test(note)) return { type: 'reject' }
  const plain = note.replace(NEGATED_APPROVE, '')
  const unsure =
    QUESTION.test(note) || CONDITION.test(note) || APPROVE_INSIDE.test(plain)
    || /^(?:但|不过|可是)/.test(note)
    || (attached && NOT_A_REASON.test(note))
    // 「不要 退回」是别退回，还是不要并退回？说不准
    || (/^(?:不|别)/.test(head) && /^(?:拒绝|退回|打回|驳回|重做)/.test(note))
    // 一句话只办一条，「拒绝所有」不能只落到其中一条上
    || /^(?:所有|全部|全都|都|其他|其余)/.test(note)
    // 「2.5」「2 个」「2 点」不是在选 2
    || (head === '2' && !/^(?![个条点号月天时分块元])[\u4e00-\u9fff]/.test(note))
    // 还带着数字或像编号的东西：多半是编号打错，或一次说了两条
    || /^\d+$/.test(note) || /#/.test(note)
    || note.split(/[\s,.。!、;:]+/).some((word) => /^(?=.*\d)(?=.*[a-z])[a-z0-9]{4}$/i.test(word))
  return unsure ? { type: 'unclear' } : { type: 'reject', note: fullWidth(note).slice(0, 500) }
}

export function parseReply(text: string): ParsedText {
  const { shortId, rest } = takeId(normalize(text))
  const body = rest.replace(/^[\s,.。!、;:~]+/, '').trimEnd()
  return { ...(shortId ? { shortId } : {}), intent: readIntent(body) }
}

function readIntent(text: string): TextIntent {
  if (!text) return { type: 'unclear' }
  if (LIST.has(joinHan(text).replace(/[\s,.。!、;:~?]+$/, ''))) return { type: 'list' }
  if (QUESTION.test(text)) return { type: 'unclear' }
  if (isApprove(text)) return { type: 'approve' }
  return readReject(text) || { type: 'unclear' }
}
