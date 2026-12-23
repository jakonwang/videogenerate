/** 把通用卡片翻译成飞书卡片 JSON 2.0。纯函数，不联网。 */
import type { Card, CardButton, CardTone } from '../types'

/** 飞书上限是 30KB（按整个请求体算），留出外层和转义的余量 */
export const CARD_MAX_BYTES = 26_000

/** 一张图的上传结果；没有 key = 没传上去，卡片里要写明 */
export type CardImage = { key?: string }

const TEMPLATE: Record<CardTone, string> = { info: 'blue', success: 'green', warning: 'orange', danger: 'red', neutral: 'grey' }
const BUTTON_TYPE: Record<CardButton['style'], string> = { primary: 'primary_filled', default: 'default', danger: 'danger' }

/**
 * 商品名、达人消息都是外人能写的：把有语法含义的符号全换成字符编号，
 * 这样写不出链接、@人、标签，网址也不会自动变成能点的。
 */
export function escapeMarkdown(text: string): string {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ')
    .replace(/[&<>~\-!*/\\[\]()#:+"'`$_|@={}]/g, (char) => `&#${char.charCodeAt(0)};`)
    // 「1. 」会变成编号列表，「www.x.com」会变成链接
    .replace(/\./g, '&#46;')
}

const chars = (text: string, max: number): string => {
  const all = [...String(text ?? '')]
  return all.length > max ? `${all.slice(0, max - 1).join('')}…` : all.join('')
}

function buttonRows(buttons: CardButton[]): object[] {
  if (!buttons.length) return []
  return [{
    tag: 'column_set',
    flex_mode: 'bisect',
    horizontal_spacing: '8px',
    columns: buttons.map((button) => ({
      tag: 'column',
      width: 'weighted',
      weight: 1,
      elements: [{
        tag: 'button',
        type: BUTTON_TYPE[button.style],
        size: 'large',
        width: 'fill',
        text: { tag: 'plain_text', content: chars(button.text, 100) },
        behaviors: [{ type: 'callback', value: button.value }],
      }],
    })),
  }]
}

function build(card: Card, images: CardImage[], textMax: number): object {
  const missing = images.filter((image) => !image.key).length
  const facts = card.facts.map((fact) => `**${escapeMarkdown(fact.label).replace(/\n/g, ' ')}**：${escapeMarkdown(chars(fact.value, Math.min(textMax, 500)))}`)
  const elements: object[] = []
  if (card.body.trim()) elements.push({ tag: 'markdown', content: escapeMarkdown(chars(card.body, textMax)) })
  if (facts.length) elements.push({ tag: 'markdown', content: facts.join('\n') })
  for (const image of images) {
    if (image.key) elements.push({ tag: 'img', img_key: image.key, alt: { tag: 'plain_text', content: '' }, scale_type: 'fit_horizontal', preview: true })
  }
  if (missing) elements.push({ tag: 'markdown', content: `有 ${missing} 张图没发出来，请到电脑上看。` })
  elements.push(...buttonRows(card.buttons))
  if (card.footer?.trim()) {
    elements.push({ tag: 'hr' })
    elements.push({ tag: 'markdown', text_size: 'notation', content: escapeMarkdown(chars(card.footer, textMax)) })
  }
  const title = chars(card.title.replace(/\s+/g, ' ').trim(), 200) || '提醒'
  return {
    schema: '2.0',
    // 转发出去别人也能点，所以关掉转发
    config: { update_multi: true, enable_forward: false, summary: { content: title } },
    header: { template: TEMPLATE[card.tone], title: { tag: 'plain_text', content: title } },
    body: { elements },
  }
}

/** 返回可以直接当 content 发的字符串；太长就缩短正文，按钮和标题不动 */
export function toFeishuCard(card: Card, images: CardImage[] = []): string {
  for (let textMax = 4000; ; textMax = Math.floor(textMax / 2)) {
    const text = JSON.stringify(build(card, images, textMax))
    // 整段还要再塞进一层 JSON，引号会变长，按塞进去以后的大小算
    if (Buffer.byteLength(JSON.stringify(text)) <= CARD_MAX_BYTES) return text
    if (textMax < 40) throw new Error('这张卡片内容太多，飞书发不了，请到电脑上看')
  }
}
