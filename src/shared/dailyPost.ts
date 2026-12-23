/**
 * 日常发：不挂车的视频。款式对不上、但画面干净的单镜头片子拿来养号，不带商品。
 * 所以文案里不能留价格、买的话、商品名和款号；视频里已经压好的字幕不动。
 */
import { isGeelarkAccount } from './geelark'

/** 至少这么长才发 */
export const DAILY_MIN_SECONDS = 5
/** 同一款、几乎一样的画面隔这么久才再发 */
export const DAILY_REPEAT_MS = 7 * 86_400_000

/** 这个号能不能发不挂车的视频。CreatOK 连的是带货授权，那种任务必须带商品；要发日常得另外授权，字段也没有公开 */
export const canPostDaily = (uid?: string) => isGeelarkAccount(uid)
export const DAILY_CHANNEL_MESSAGE = '这个号是带货授权，不挂车的视频发不了：CreatOK 要另外授权「普通发布」，软件还没接上'

const BUY = [
  /mua (ngay|liền|hàng)|đặt (hàng|mua)|chốt đơn|giỏ hàng|gio hang|giá (chỉ|sốc|rẻ)|giảm giá|khuyến mãi|sale|freeship|miễn phí|voucher|link (ở|bio|bên)|bấm vào|nhấn vào/iu,
  /ตะกร้า|สั่งซื้อ|สั่งเลย|ซื้อเลย|ลดราคา|โปรโมชั่น|ส่งฟรี|ราคา/u,
  /beli (sekarang|di)|keranjang|checkout|diskon|promo|gratis ongkir|harga|beg kuning|troli|pautan/iu,
  /\b(buy|shop|order) (now|today|here)\b|add to cart|\bcart\b|discount|\bdeal\b|free shipping|\bprice\b|link in bio|\boff\b/iu,
  /购物车|小黄车|下单|购买|包邮|优惠|折扣|特价|价格|链接/u,
]
const PRICE = /(?:[₫฿₱$¥€]|\b(?:rp|rm|vnd|php|usd))\s*\d|\d[\d.,]*\s*(?:k|đ|₫|vnd|rp|rm|฿|บาท|php|₱|\$|usd|元|块|%)(?![\p{L}\p{N}])/iu
const CODE = /#?(?<![\p{L}\p{N}])[a-z]{1,3}-\d{1,6}[a-z]?(?![\p{L}\p{N}])|#\d+(?![\p{L}\p{N}])/giu
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 去掉价格、买的话、商品名、款号；一句里有价格或买的话，整句去掉 */
export function dailyCaption(text: string | undefined, names: Array<string | undefined> = []): string {
  let left = String(text || '').normalize('NFC')
  for (const name of names) if (name && name.trim().length >= 2) left = left.replace(new RegExp(escape(name.trim().normalize('NFC')), 'giu'), ' ')
  return left
    .split(/(?<=[!?。！？\n])|(?<=\.)(?=\s)|\s[-–—|·]\s|[，,；;](?!\d)/u)
    .filter((part) => !PRICE.test(part) && !BUY.some((word) => word.test(part)))
    .map((part) => part.replace(CODE, ' ').replace(/\s+/g, ' ').trim())
    .filter((part) => /[\p{L}\p{N}]/u.test(part))
    .join(' ')
    .trim()
}

type Post = { noCart?: true; productId?: string; productTitle?: string; productLinkTitle?: string; videoTitle?: string; description?: string; aiGenerated?: boolean }
/** 交给平台前最后收一遍：不带商品、文案干净、AI 做的照实标 */
export function dailyPost<T extends Post>(task: T): T {
  if (!task.noCart) return task
  const names = [task.productTitle, task.productLinkTitle]
  return { ...task, productId: undefined, productTitle: undefined, productLinkTitle: undefined, videoTitle: dailyCaption(task.videoTitle, names), description: dailyCaption(task.description, names) || undefined, aiGenerated: true }
}
