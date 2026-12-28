import { randomUUID } from 'node:crypto'
import { isStoryGenre, type StoryCast, type StoryGenre, type StoryIdea, type StoryKind, type StoryLine, type StoryProductUse, type StoryShot, type StoryVoice } from '../../../shared/storyVideo'
import { languageOf, nationOf, plainWords, speechSeconds } from './words'

/** AI 写回来的点子、分镜：整理成固定的样子。整理不了的写进 issues，让它再写一次 */

const RULES: Record<StoryKind, { shots: [number, number]; seconds: [number, number]; people: [number, number] }> = {
  drama: { shots: [4, 7], seconds: [12, 26], people: [1, 3] },
  creative: { shots: [2, 3], seconds: [8, 12], people: [0, 2] },
}
const MIN_SHOT = 2.4
export const MAX_SHOT = 8
const str = (value: unknown, max = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim()
const clamp = (value: unknown, [low, high]: [number, number], fallback: number) => {
  const n = Math.round(Number(value))
  return Number.isFinite(n) && value !== null && value !== '' ? Math.min(high, Math.max(low, n)) : fallback
}
const uid = () => randomUUID().replace(/-/g, '').slice(0, 6)
const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
const CJK = /[\u3040-\u30ff\u3400-\u9fff]/

/** 不和 avoid、也不和彼此重名 */
export function normalizeIdeas(raw: any, kind: StoryKind, avoid: string[], wanted?: StoryGenre): StoryIdea[] {
  const { shots, seconds, people } = RULES[kind]
  const key = (title: string) => title.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
  const seen = new Set(avoid.map(key))
  return list(raw?.ideas ?? raw).flatMap((idea): StoryIdea[] => {
    const [title, hook, twist, product] = [str(idea?.title, 24), str(idea?.hook, 120), str(idea?.twist, 120), str(idea?.product, 120)]
    if (![title, hook, twist, product].every((text) => CJK.test(text)) || seen.has(key(title))) return []
    seen.add(key(title))
    const genre = kind !== 'drama' ? undefined : wanted ?? (isStoryGenre(idea.genre) ? idea.genre : undefined)
    return [{ id: `i${uid()}`, ...(genre ? { genre } : {}), title, hook, twist, product, shots: clamp(idea.shots, shots, kind === 'drama' ? 5 : 2), seconds: clamp(idea.seconds, seconds, kind === 'drama' ? 18 : 10), people: clamp(idea.people, people, kind === 'drama' ? 2 : 0) }]
  }).slice(0, 3)
}

const YOUNG = '(?:child(?:ren)?|kids?|bab(?:y|ies)|toddlers?|infants?|teen(?:age(?:rs?|d)?|s)?|schoolgirls?|schoolboys?|little (?:girl|boy)s?|minors|underage)'
const MINOR = new RegExp(`\\b${YOUNG}\\b`, 'i')
/** 不是在说小孩：满天星、浅蓝、碎发；「画面里没有小孩」也不是 */
const NOT_YOUNG = new RegExp(`\\bbaby(?:['’]?s)?[- ](?:breath|blue|pink|hairs?|soft)\\b|\\b(?:no|without)\\s+(?:any\\s+)?${YOUNG}(?:(?:\\s*,\\s*(?:or\\s+|and\\s+)?|\\s+(?:or|and)\\s+)${YOUNG})*\\b`, 'gi')
/** 写到未成年人的那个词；没有返回空。「5-year anniversary」不是年龄，要有 old 才算 */
export function youngWord(text: string): string {
  const age = [...text.matchAll(/\b(?:aged?|age of)\s*(\d{1,2})\b|\b(\d{1,2})[- ]?(?:years?[- ]old|y\/?o)\b/gi)].find((match) => Number(match[1] ?? match[2]) < 18)
  return age?.[0] ?? MINOR.exec(text.replace(NOT_YOUNG, ' '))?.[0] ?? ''
}

/** 这句话念完要几秒：人物说的比旁白慢；字幕只要看得完 */
export const lineSeconds = (line: StoryLine | undefined, language: string) => (!line ? 0 : line.mode === 'caption' ? Math.min(3, speechSeconds(line.text, language, true)) : speechSeconds(line.text, language, line.mode === 'narrate'))

/** 先保证每句念得完，再把总时长收进范围。talk：从头讲到尾的片子说完就切，不为凑时长拉长 */
export function fitSeconds(wanted: number[], needs: number[], kind: StoryKind, talk = false): number[] {
  const [low, high] = RULES[kind].seconds
  const floor = needs.map((need) => Math.min(MAX_SHOT, Math.max(MIN_SHOT, need)))
  let out = wanted.map((sec, i) => Math.min(MAX_SHOT, Math.max(floor[i]!, Number.isFinite(sec) && sec > 0 ? sec : 3.5)))
  const total = () => out.reduce((sum, sec) => sum + sec, 0)
  if (total() > high) {
    const slack = out.reduce((sum, sec, i) => sum + sec - floor[i]!, 0)
    const share = slack > 0 ? Math.min(1, (total() - high) / slack) : 0
    out = out.map((sec, i) => sec - (sec - floor[i]!) * share)
  } else if (total() < low && !talk) {
    const room = out.reduce((sum, sec) => sum + MAX_SHOT - sec, 0)
    const share = room > 0 ? Math.min(1, (low - total()) / room) : 0
    out = out.map((sec) => sec + (MAX_SHOT - sec) * share)
  }
  return out.map((sec) => Math.min(MAX_SHOT, Math.ceil(sec * 10 - 0.001) / 10))
}

/** 戴上、摘下、递过去：12-27 用户那条就坏在这里，多出两只手还中途跳镜头 */
const FIDDLE = /\b(?:put(?:s|ting)?\s+(?:it|them|on\b|(?:the|her|his|a)\s+(?!(?:\w+\s+)?(?:hands?|arms?|head|fingers?|palms?)\b)(?:\w+\s+){1,3}on\b)|tak(?:es?|ing)\s+(?:it\s+|them\s+|(?:the|her|his)\s+(?:\w+\s+){1,3})?off\b|(?:un)?(?:fasten|clasp|hook)(?:s|es|ing)?\b|hand(?:s|ing)?\s+(?:it|them|over|(?:the|a)\s+(?:\w+\s+){1,3}(?:to|over))\b|pass(?:es|ing)?\s+(?:it|them|(?:the|a)\s+(?:\w+\s+){1,3}to)\b)/i
/** 动作里有 AI 拍不好的；没有返回空 */
export const fiddly = (videoPrompt: string) => FIDDLE.exec(videoPrompt.replace(/\b(?:no|never|not|without)\b[^.]*/gi, ' '))?.[0] ?? ''

/** 只在照片里、或在镜头外面的人：不在画面里，不能算进「应该有几个人」（12-28 白画了两张） */
export function onlyElsewhere(text: string, id: string) {
  const who = `[${id}]`
  if (!text.includes(who)) return false
  const seen = text
    .replace(/\b(?:snapshot|photo|photograph|picture|portrait|selfie|image) of \[\w+\](?:(?:, | and |, and )\[\w+\])*/gi, '')
    .replace(/\[\w+\],? (?:who is |is )?(?:just |sitting |standing )?(?:off[- ]camera|off[- ]screen|out of (?:the )?frame|outside (?:the )?frame)/gi, '')
  return !seen.includes(who)
}

/** 人不会这么说话，一说就成了广告 */
const SELLS = /链接|购物车|购物篮|小黄车|下单|购买|点击|优惠|打折|折扣|包邮|库存|客服/

/** 剧情里出现这些，观众就猜到要卖东西 */
const GOODS = /手链|手镯|项链|耳环|耳钉|戒指|脚链|首饰|饰品|珠宝|手机链|礼物|礼盒|首饰盒|购物|下单|购物车|广告/

/** 原文是不是成片语言：不能有汉字；越南语几个词里总有带声调的 */
export function foreignLine(text: string, language: string): boolean {
  if (CJK.test(text)) return true
  const { code } = languageOf(language)
  if (code === 'th') return !/[\u0e00-\u0e7f]/.test(text)
  return code === 'vi' && plainWords(text).split(' ').length > 4 && text.normalize('NFD').replace(/đ/gi, 'd\u0300').search(/\p{M}/u) < 0
}

/** 人物说明是给用户看的：写成英文时只留年龄 */
const chineseLook = (look: string, prompt: string) => {
  if (CJK.test(look)) return look
  const age = /\b([2-7]\d)\b/.exec(prompt)?.[1]
  return age ? `${age} 岁` : ''
}

export type Script = { cast: StoryCast[]; shots: StoryShot[] }

export function normalizeScript(raw: any, input: { kind: StoryKind; voice: StoryVoice; language: string; /** 上一集的人物，按 p1、p2 排 */ last?: { cast: StoryCast[] } }): { script?: Script; issues: string[] } {
  const { kind, voice, language } = input
  const rules = RULES[kind]
  const issues: string[] = []
  const languageName = languageOf(language).name
  const ids = new Map<string, string>()
  // 老人物连图一起沿用，AI 就算改写了他的样子也不听
  const known = input.last?.cast ?? []
  known.forEach((one, i) => ids.set(`p${i + 1}`, one.id))
  const fresh = list(raw?.cast).filter((one) => !known.length || !ids.has(str(one?.key, 12).toLowerCase())).slice(0, known.length ? 1 : rules.people[1])
  const cast = [...known, ...fresh.map((one, at): StoryCast => {
    const i = known.length + at
    const key = str(one?.key, 12) || `p${i + 1}`
    const id = `p${i + 1}${uid()}`
    ids.set(key.toLowerCase(), id)
    // 常按中文店主写成中国人：片子是给当地人看的
    const prompt = str(one?.prompt, 700).replace(/\bChinese\b/g, nationOf(language))
    if (prompt.length < 20 || CJK.test(prompt)) issues.push(`cast ${key}: "prompt" must be a full English description`)
    const young = youngWord(prompt)
    if (young) issues.push(`cast ${key}: must be an adult of 20 or older, "${young}" is not allowed`)
    const animal = kind === 'drama' && /^[a-z]{3,12}$/i.test(str(one?.animal)) && !/^(none|null|person|human|false)$/i.test(str(one?.animal)) ? str(one.animal).toLowerCase() : ''
    return { ...(animal ? { animal } : {}), id, name: str(one?.name, 12) || `人物 ${i + 1}`, look: chineseLook(str(one?.look, 80), animal ? '' : prompt), prompt, gender: /^(male|man|男)/i.test(str(one?.gender)) ? 'male' : 'female' }
  })]
  if (cast.length < rules.people[0]) issues.push('"cast" needs at least one person')

  /** 提示词里的 p1 换成带编号的 [p1xxxxxx]，画图时再换成「照片 1 里的人」 */
  const mark = (text: string, used?: Set<string>) => text.replace(/\[?\bp(\d)\b\]?/gi, (whole, n) => {
    const id = ids.get(`p${n}`)
    if (!id) return whole.startsWith('[') ? 'the person' : whole
    used?.add(id)
    return `[${id}]`
  })
  const look = str(raw?.productLook, 400).replace(/[."\s]+$/, '')
  const looks = look && !CJK.test(look) ? ` The product looks like this: ${look}.` : ''
  const rows = list(raw?.shots)
  if (rows.length < rules.shots[0] || rows.length > rules.shots[1]) issues.push(`"shots" must have ${rules.shots[0]}-${rules.shots[1]} items, not ${rows.length}`)

  const shots = rows.slice(0, rules.shots[1]).map((row, i): StoryShot => {
    const at = `shot ${i + 1}`
    const product: StoryProductUse = (['none', 'seen', 'close', 'morph'] as const).find((use) => use === str(row?.product).toLowerCase()) ?? 'none'
    const used = new Set(list(row?.cast).flatMap((key) => ids.get(str(key).replace(/[[\]]/g, '').toLowerCase()) ?? []))
    // 尾帧才带人物的照片；画首帧时按 [编号] 认人
    const imagePrompt = mark(str(row?.imagePrompt, 1200), used)
    const lastPrompt = mark(str(row?.lastPrompt, 1200), used)
    for (const id of [...used]) if (onlyElsewhere(`${imagePrompt} ${lastPrompt}`, id)) used.delete(id)
    const videoPrompt = mark(str(row?.videoPrompt, 800))
    if (imagePrompt.length < 20 || CJK.test(imagePrompt)) issues.push(`${at}: "imagePrompt" must be a full English description`)
    if (videoPrompt.length < 10 || CJK.test(videoPrompt)) issues.push(`${at}: "videoPrompt" must be English and say what moves`)
    const fiddle = kind === 'drama' && product !== 'none' && product !== 'morph' ? fiddly(videoPrompt) : ''
    if (fiddle) issues.push(`${at}: "${fiddle}" cannot be filmed with the product, the video melts. Show the moment before or after, with the product still`)
    if (product === 'morph' && lastPrompt.length < 20) issues.push(`${at}: a morph shot needs "lastPrompt", the last frame with the real product`)
    const young = youngWord(`${imagePrompt} ${lastPrompt}`)
    if (young) issues.push(`${at}: no children or minors, take out "${young}"`)
    const scene = str(row?.scene, 100)
    const part = kind !== 'drama' ? undefined : str(row?.part).toLowerCase() === 'reveal' ? 'reveal' as const : 'story' as const
    if (!CJK.test(scene)) issues.push(`${at}: "scene" must be one Chinese sentence`)

    let line: StoryLine | undefined
    const text = str(row?.line?.text, 300).replace(/^["“”'\s]+|["“”'\s]+$/g, '')
    if (text) {
      const zh = str(row.line.zh, 200)
      const speaker = ids.get(str(row.line.speaker).replace(/[[\]]/g, '').toLowerCase())
      // 近景和变身的镜头里没有脸，开不了口
      const face = Boolean(speaker) && (product === 'none' || product === 'seen')
      // 旁白片子里也可以有一个人开口说关键的一句
      const speaks = face && (voice === 'speak' || (voice === 'narrate' && kind === 'drama' && row.line.onCamera === true))
      // 短剧里没人开口的镜头由主角讲，不能只挂字没声音
      const silent = kind === 'drama' && voice === 'speak' ? 'narrate' : voice === 'speak' ? 'caption' : voice
      if (speaks) used.add(speaker!)
      line = { mode: speaks ? 'speak' : silent, ...(speaks ? { speaker } : {}), text, zh }
      if (foreignLine(text, language)) issues.push(`${at}: "text" must be natural ${languageName} with its proper spelling`)
      if (!CJK.test(zh)) issues.push(`${at}: "zh" must give the meaning in Simplified Chinese`)
      if (lineSeconds(line, language) > MAX_SHOT) issues.push(`${at}: the line is too long to be said in one shot, make it much shorter: ${JSON.stringify(text)}`)
    }
    return {
      id: `s${i + 1}${uid()}`, ...(part ? { part } : {}), scene, cast: cast.map((one) => one.id).filter((id) => used.has(id)), product, seconds: Number(row?.seconds), ...(line ? { line } : {}),
      imagePrompt: imagePrompt + (product === 'seen' || product === 'close' ? looks : ''), videoPrompt, ...(product === 'morph' ? { lastPrompt: lastPrompt + looks } : {}),
    }
  })
  if (kind === 'drama') {
    // 商品是答案，不是贴在后面的广告（12-28 用户否了硬切广告）：揭底前露一点、提一句都不行
    const first = shots.findIndex((shot) => shot.part === 'reveal')
    if (first < 3 || shots.length - first > 3 || shots.slice(first).some((shot) => shot.part !== 'reveal')) issues.push('first 3-5 "story" shots, then the last 1-3 shots with "part":"reveal"')
    else {
      if (!shots.slice(first).some((shot) => shot.product === 'close')) issues.push('one "reveal" shot must be a "close" close-up of the product')
      shots.slice(0, first).forEach((shot, i) => {
        if (shot.product !== 'none') issues.push(`shot ${i + 1}: the product must not be seen in the "story" part, "product" is "none"`)
        const hint = GOODS.exec(`${shot.scene} ${shot.line?.zh ?? ''}`)?.[0]
        if (hint) issues.push(`shot ${i + 1}: "${hint}" gives the end away, nothing like the product, a present or shopping before the reveal`)
      })
    }
    shots.forEach((shot, i) => {
      const sell = SELLS.exec(shot.line?.zh ?? '')?.[0]
      if (sell) issues.push(`shot ${i + 1}: "${sell}" sounds like an advertisement, let the character say what one really says in this trouble`)
    })
  }
  if (kind === 'creative' && !shots.some((shot) => shot.product === 'close' || shot.product === 'morph')) issues.push('at least one shot must be "morph" or "close"')
  if (kind === 'creative' && shots.at(-1)?.product === 'none') issues.push('the last shot must show the real product')
  if (voice === 'speak' && cast.length && !shots.some((shot) => shot.line?.mode === 'speak')) issues.push('somebody of the cast has to speak: set "speaker" to a person who is in that shot')
  if (voice !== 'speak' && !shots.some((shot) => shot.line)) issues.push('the shots have no lines')
  if (kind === 'drama' && voice !== 'caption') {
    const mute = shots.flatMap((shot, i) => (shot.line ? [] : [i + 1]))
    // 人物自己说的片子：瞪一眼、亮出商品可以不说话
    const most = voice === 'speak' ? 2 : 1
    if (mute.length > most) issues.push(`shots ${mute.join(', ')} are silent: at most ${most} may be without words`)
  }
  if (kind === 'drama') shots.forEach((shot, i) => { if (shot.cast.length > 2) issues.push(`shot ${i + 1}: at most 2 people in one shot`) })
  if (kind === 'drama' && voice === 'narrate' && shots.filter((shot) => shot.line?.mode === 'speak').length > 4) issues.push('at most 4 shots are spoken on camera, the narrator tells the rest')
  if (issues.length) return { issues }

  const seconds = fitSeconds(shots.map((shot) => shot.seconds), shots.map((shot, i) => lineSeconds(shot.line, language) + (shot.line && i === shots.length - 1 ? 0.6 : 0)), kind, kind === 'drama' && voice !== 'caption')
  // 写了却没出场的人物不画，省一张图的钱
  const seen = new Set(shots.flatMap((shot) => shot.cast))
  const kept = cast.filter((one) => seen.has(one.id) || shots.some((shot) => shot.line?.speaker === one.id))
  return { script: { cast: kept, shots: shots.map((shot, i) => ({ ...shot, seconds: seconds[i]! })) }, issues: [] }
}
