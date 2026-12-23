/**
 * 自动发布前的两道关（挂车、不挂车都要过）：
 * 1. 同一批画面只发同一个号；2. 参考自家旧片只回原来那个号、隔满 30 天，参考别人的不能和原片几乎一样。
 * 外加一条没有放行按钮的：同一个文件只发一次。
 * 背景、光线、构图和原片差不多是正常的，不拦；像不像由出图那边标（nearCopy），这里不看图。
 */

/** pick 这款要你选固定发哪个号；account 同一批画面发过别的号；own 参考是自家旧片；copy 和原片几乎一样；unknown 不知道参考是谁的 */
export type PublishHold = 'pick' | 'account' | 'own' | 'copy' | 'unknown'
/** 能点「照样发」的；pick 不行，选好号就自己接着排 */
export const PUBLISH_HOLDS: PublishHold[] = ['account', 'own', 'copy', 'unknown']
/** 参考自家旧片要隔这么久 */
export const OWN_SOURCE_GAP_MS = 30 * 86_400_000

export type ClipSource = {
  /** 不是照着别人的视频拍的，没有「原片」 */
  none?: true
  /** 参考视频的编号 */
  id?: string
  /** 作者账号；查不到就空着 */
  author?: string
  /** 只查到作者的昵称 */
  nickname?: string
  /** 是自家发的；uid 是连着的那个号，没连就只有 author */
  own?: { uid?: string }
  /** 有编号，还没去网页查过作者 */
  pending?: true
  /** 没有编号的本地视频，拿画面和自家发过的片比：clear 没撞上，wait 还没比完，blind 参考文件比不了 */
  footage?: 'clear' | 'wait' | 'blind'
  /** 自家旧片里原文件删了、没法比的有几条 */
  missing?: number
  postedAt?: number
  nearCopy?: { why?: string }
}
/** 同一批画面里别的已经发了、排了的 */
export type ClipKin = { uid: string; name?: string; sent: boolean; at: number }
/** other 这款却用另一个号发；nodate 查不到哪天发的；wait 没隔满 30 天；stuck 那个号现在用不了 */
export type OwnWhy = 'other' | 'nodate' | 'wait' | 'stuck'
export type GuardAccount = { uid: string; name: string; paused?: boolean }
export type GuardResult = { /** 只能发这个号 */ only?: string; /** 放行了但要让人知道的 */ note?: string; holds: Array<{ code: PublishHold; reason: string; /** own 是哪一种，界面按语言写 */ why?: OwnWhy }> }

const day = (at: number) => { const d = new Date(at); return `${d.getMonth() + 1} 月 ${d.getDate()} 日` }

export function guardClip(input: { source: ClipSource; kin: ClipKin[]; /** 这一款以前发过、排过的 */ history?: ClipKin[]; /** 你给这款指定的号 */ home?: string; accounts: GuardAccount[]; released?: PublishHold[]; now: number }): GuardResult {
  const { source, accounts, now } = input
  const released = new Set(input.released)
  const holds: GuardResult['holds'] = []
  const hold = (code: PublishHold, reason: string, why?: OwnWhy) => { if (!released.has(code)) holds.push({ code, reason, ...(why ? { why } : {}) }) }
  const nameOf = (uid?: string, name?: string) => accounts.find((item) => item.uid === uid)?.name || name || '别的号'
  const usable = (uid?: string) => accounts.some((item) => item.uid === uid && !item.paused)
  const stuck = (uid?: string) => (accounts.some((item) => item.uid === uid) ? '现在暂停了' : '没有选来自动发')
  let only: string | undefined
  let note: string | undefined

  // 先认真发出去的，再认排好的
  const kin = [...input.kin].sort((a, b) => Number(b.sent) - Number(a.sent) || a.at - b.at)[0]
  if (kin && !released.has('account')) {
    only = kin.uid
    if (!usable(kin.uid)) hold('account', `同一批画面已经${kin.sent ? '发过' : '排在'} ${nameOf(kin.uid, kin.name)}，只能接着用它发；这个号${stuck(kin.uid)}`)
  } else if (input.home) {
    // 指定的号比发布历史优先
    only = input.home
    if (!usable(only)) hold('pick', `这款指定只发 ${nameOf(only)}，这个号${stuck(only)}；恢复它，或给这款改选一个号`)
  } else if (!released.has('account')) {
    const used = [...new Map((input.history || []).map((item) => [item.uid, item])).values()]
    if (used.length > 1) hold('pick', `这款在${used.length === 2 ? '两' : ` ${used.length} `}个号都发过（${used.map((item) => nameOf(item.uid, item.name)).join('、')}），请选以后发哪个`)
    else if (used[0]) {
      only = used[0].uid
      if (!usable(only)) hold('pick', `这款一直在 ${nameOf(only, used[0].name)} 发，这个号${stuck(only)}，请选以后发哪个`)
    }
  }

  if (source.own && !source.pending && !released.has('own')) {
    const { uid } = source.own
    const name = nameOf(uid, source.author)
    if (only && only !== uid) hold('own', `参考视频是自家 ${name} 发过的，这款却是用 ${nameOf(only, kin?.name)} 发，两个号会重复`, 'other')
    else {
      only = uid
      const ready = (source.postedAt || 0) + OWN_SOURCE_GAP_MS
      const when = source.postedAt ? `${day(source.postedAt)}` : '以前'
      if (!source.postedAt) hold('own', `参考视频是自家 ${name} 发过的，查不到哪天发的，不知道有没有隔满 30 天`, 'nodate')
      else if (now < ready) hold('own', `参考视频是自家 ${name} 在 ${when}发过的，画面差不多，只能用 ${name} 发，还要等到 ${day(ready)}（隔满 30 天）`, 'wait')
      else if (!usable(uid)) hold('own', `参考视频是自家 ${name} 发过的，只能用 ${name} 发；这个号${stuck(uid)}`, 'stuck')
    }
  } else if (!source.own && source.footage === 'clear') {
    note = `来源没查到，画面没撞上自家的${source.missing ? `（有 ${source.missing} 条旧片原文件删了，没比）` : ''}`
  } else if (!source.own && source.footage === 'wait') {
    hold('unknown', '参考视频没有编号，还在和自家发过的片比画面，没撞上就自动接着排')
  } else if (source.pending) {
    hold('unknown', `还在查参考视频是谁发的${source.nickname ? `（昵称「${source.nickname}」）` : ''}，查到就自动接着排`)
  } else if (!source.own && !source.none && !source.author) {
    hold('unknown', `参考视频来源不明${source.nickname ? `（只看到昵称「${source.nickname}」）` : ''}，不知道是不是自家发过的，你看一眼再决定`)
  }
  if (source.nearCopy) hold('copy', `和原片几乎一样，容易被判搬运${source.nearCopy.why ? `：${source.nearCopy.why.slice(0, 80)}` : ''}`)
  return { ...(only ? { only } : {}), ...(note ? { note } : {}), holds }
}

/** 画面指纹：每秒一张 9×8 的灰度小图，相邻两格比明暗得 64 位 */
export function frameHash(gray: ArrayLike<number>): string {
  let out = ''
  for (let y = 0; y < 8; y += 1) {
    let byte = 0
    for (let x = 0; x < 8; x += 1) byte = (byte << 1) | Number(gray[y * 9 + x]! > gray[y * 9 + x + 1]!)
    out += byte.toString(16).padStart(2, '0')
  }
  return out
}
const BITS = Array.from({ length: 16 }, (_, n) => n.toString(2).replace(/0/g, '').length)
const apart = (a: string, b: string) => { let n = 0; for (let i = 0; i < 16; i += 1) n += BITS[parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16)]!; return n }
/** 太平的画面（纯色、全黑）指纹没有意义 */
const plain = (hash: string) => { const ones = apart(hash, '0000000000000000'); return ones < 8 || ones > 56 }

/** 自己的两条片子是不是同一批画面：短的那条八成以上的画面都能在另一条里找到 */
export function sameFootage(a: string[], b: string[], limit = 6): boolean {
  const [short, long] = [a, b].map((list) => list.filter((hash) => !plain(hash))).sort((x, y) => x.length - y.length) as [string[], string[]]
  if (short.length < 2) return false
  return short.filter((hash) => long.some((other) => apart(hash, other) <= limit)).length >= short.length * 0.8
}
