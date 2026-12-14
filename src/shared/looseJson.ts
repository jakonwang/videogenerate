/**
 * AI 写的 JSON 偶尔有小毛病：结尾多一个或少一个括号、字符串里有没转义的引号或换行、多余的逗号、写到一半被截断。
 * 先按标准 JSON 解析；不行再修一遍，能救回来的内容都救回来。实在修不好才抛错。
 */

type Opener = '{' | '['
const CLOSER: Record<Opener, string> = { '{': '}', '[': ']' }

/** 最后一个有意义的记号，用来判断要不要补逗号、补 null */
type Last = 'start' | 'open' | 'close' | 'comma' | 'colon' | 'key' | 'value' | 'literal'

/**
 * 按括号配对把文本重排成合法 JSON。
 * closeInner：遇到对不上的右括号时，true 当作「里层少写了右括号」先把里层补齐，false 当作「多写了一个」直接丢掉。
 */
function repair(text: string, closeInner: boolean): string {
  let out = ''
  const stack: Opener[] = []
  let inString = false
  let stringIsKey = false
  // 写成 as：last 也会在内部函数里被改成 'close'，不能让 TS 按赋值收窄
  let last = 'start' as Last
  const top = () => stack[stack.length - 1]
  /** 右括号前面悬着的东西收拾干净：多余的逗号去掉，只写了键没写值的补 null */
  const settle = () => {
    if (last === 'comma') out = out.replace(/,\s*$/, '')
    else if (last === 'key') out += ':null'
    else if (last === 'colon') out += 'null'
  }
  /** 新的值或键前面如果紧挨着上一个值，说明漏了逗号 */
  const beforeValue = () => {
    if (last === 'close' || last === 'value' || last === 'literal') out += ','
    else if (last === 'key') out += ':'
  }
  const closeTop = () => {
    settle()
    out += CLOSER[stack.pop()!]
    last = 'close'
  }

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      if (ch === '\\') {
        out += ch + (text[i + 1] ?? '\\')
        i += 1
      } else if (ch === '"') {
        // 真正的结束引号后面只会跟逗号、冒号、右括号或者结尾；否则是字符串里没转义的引号
        let j = i + 1
        while (j < text.length && /\s/.test(text[j])) j += 1
        const next = text[j]
        if (next === undefined || next === ',' || next === '}' || next === ']' || next === ':') {
          out += '"'
          inString = false
          last = stringIsKey ? 'key' : 'value'
        } else out += '\\"'
      } else if (ch < ' ') out += ch === '\n' ? '\\n' : ch === '\r' ? '\\r' : ch === '\t' ? '\\t' : ' '
      else out += ch
      continue
    }
    if (/\s/.test(ch)) {
      out += ch
      continue
    }
    if (ch === '"') {
      stringIsKey = top() === '{' && (last === 'open' || last === 'comma' || last === 'close' || last === 'value' || last === 'literal')
      beforeValue()
      inString = true
      out += ch
    } else if (ch === '{' || ch === '[') {
      beforeValue()
      stack.push(ch)
      out += ch
      last = 'open'
    } else if (ch === '}' || ch === ']') {
      const want: Opener = ch === '}' ? '{' : '['
      if (top() === want) closeTop()
      else if (closeInner && stack.includes(want)) {
        while (top() !== want) closeTop()
        closeTop()
      }
      // 其余情况是多出来的右括号，丢掉
      if (!stack.length) return out
    } else if (ch === ',') {
      if (last === 'comma' || last === 'open' || last === 'colon') continue
      if (last === 'key') out += ':null'
      out += ch
      last = 'comma'
    } else if (ch === ':') {
      if (last !== 'key') continue
      out += ch
      last = 'colon'
    } else {
      // 数字、true、false、null
      if (last !== 'literal') beforeValue()
      out += ch
      last = 'literal'
    }
  }
  // 写到一半断了：把开着的字符串和括号都收尾
  if (inString) {
    out += '"'
    last = stringIsKey ? 'key' : 'value'
  }
  while (stack.length) closeTop()
  return out
}

/** 去掉代码块标记和开头的说明文字，从第一个 { 或 [ 开始 */
function jsonBody(raw: string): string {
  const text = String(raw ?? '').replace(/^﻿/, '')
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)(?:```|$)/i)
  const body = fenced && /[[{]/.test(fenced[1]) ? fenced[1] : text
  const start = body.search(/[[{]/)
  return start < 0 ? '' : body.slice(start)
}

export function parseLooseJson(raw: string): unknown {
  const body = jsonBody(raw)
  if (!body) throw new SyntaxError('没有找到 JSON')
  try {
    return JSON.parse(body)
  } catch {
    // 往下修
  }
  // 两种修法都试，留下保住内容更多的那个
  let best: { value: unknown; size: number } | undefined
  for (const closeInner of [false, true]) {
    try {
      const value = JSON.parse(repair(body, closeInner)) as unknown
      const size = JSON.stringify(value).length
      if (!best || size > best.size) best = { value, size }
    } catch {
      // 这种修法不行，试下一种
    }
  }
  if (!best) throw new SyntaxError('JSON 修不好')
  return best.value
}
