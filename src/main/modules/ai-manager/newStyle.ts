/**
 * 新款请老达人拍：还在给店里拍、出单多的达人，看到新款最可能马上拍。
 * 还有「试新品类」：卖耳环卖得好的，问愿不愿意拍同图案的项链、手链。
 * 停更的归 comeback.ts。这里只挑人、挑款、写私信；能不能自己发由设置定（默认先等你批准）。
 */
import { fillMessage, shortProductName } from '../../../shared/creatorOutreach'
import { COMEBACK_QUIET_DAYS, plainTitle, productKind, sellersToContact, sellsKind, type SellerContactInput } from './comeback'

const DAY = 86_400_000
/** 上架多少天以内算新款 */
export const NEW_STYLE_DAYS = 30

const MESSAGE_VN = 'Chào {name}! Cảm ơn bạn đã quay video cho {shop}, video của bạn bán rất tốt ❤️ Shop vừa lên mẫu mới {product}, bạn có muốn quay thử mẫu này không? Bạn thích thì nhắn shop nhé!'
const MESSAGE_EN = 'Hi {name}! Thank you for filming for {shop}, your videos are selling really well ❤️ We just launched a new style: {product}. Would you like to film it? Just message us if you like it!'
const ZH = (name: string, product: string) => `你好 ${name}！谢谢你给店里拍视频，卖得很好。我们刚上了新款「${product}」，想不想拍拍看？喜欢就告诉我们。`

export type NewStyleProduct = { productId: string; title: string; status: string; createdAt?: number; stock: number; codes?: string[]; sold?: number | null; views?: number | null }
export type NewStylePick = { creatorId: string; handle: string; nickname: string; avatar?: string; followers: number; orders: number; gmv: number; productId: string; product: string; listedDays: number; text: string; zh: string }

/** 标题开头的价格、赠品（「(99k)」「[Tặng hộp quà]」）不写进私信：不替你承诺 */
export const styleName = (title: string) => shortProductName(plainTitle(title.replace(/^(\s*[([【（][^)\]】）]*[)\]】）])+\s*/, '')))
/** 「进直播间留言选款」这种链接不是一个款 */
const LIVE_LINK = /vào live|livestream|\bcmt\b|直播/i

export function pickNewStyle(input: SellerContactInput & {
  /** 本店的商品，新款从这里挑 */
  products: NewStyleProduct[]
  /** 达人拍过、申请过的商品各是什么款号 */
  codes?: Map<string, string[]>
  /** 达人申请过哪些商品的样品（按达人编号）：已经在跟进，不用再推 */
  applied?: Map<string, Set<string>>
  /** 这一轮「停更请再拍」已经选中的人 */
  taken?: Set<string>
  limit: number
}): NewStylePick[] {
  const { shop, now } = input
  const fresh = input.products
    .filter((item) => item.status === 'live' && item.stock > 0 && item.createdAt && item.createdAt <= now && now - item.createdAt <= NEW_STYLE_DAYS * DAY && !LIVE_LINK.test(item.title))
    .map((item) => ({ ...item, name: styleName(item.title) }))
    .filter((item) => item.name)
    .sort((a, b) => (b.sold || 0) - (a.sold || 0) || (b.views || 0) - (a.views || 0) || (b.createdAt || 0) - (a.createdAt || 0))
  if (!fresh.length) return []
  const vn = String(shop.region || '').toUpperCase() === 'VN'
  const out: NewStylePick[] = []
  for (const person of sellersToContact(input)) {
    if (out.length >= input.limit) break
    if (person.quiet >= COMEBACK_QUIET_DAYS[0] || input.taken?.has(person.id)) continue
    // 同一款可能有几条链接：编号、款号、名字有一样的都算拍过
    const done = new Set([...person.products, ...(input.applied?.get(person.id) || [])])
    const doneCodes = new Set([...done].flatMap((id) => input.codes?.get(id) || []))
    const doneNames = new Set([...person.titles].map((title) => styleName(title).toLowerCase()))
    const product = fresh.find((item) => sellsKind(person, item.title) && !done.has(item.productId) && !(item.codes || []).some((code) => doneCodes.has(code)) && !doneNames.has(item.name.toLowerCase()))
    if (!product) continue
    const { name, video } = person
    out.push({
      creatorId: person.id, handle: video.creatorHandle, nickname: name, avatar: video.creatorAvatar, followers: video.followers || 0,
      orders: person.orders, gmv: person.gmv, productId: product.productId, product: product.name, listedDays: Math.floor((now - product.createdAt!) / DAY),
      text: fillMessage(vn ? MESSAGE_VN : MESSAGE_EN, { name, handle: video.creatorHandle, shop: shop.name, product: product.name }),
      zh: ZH(name, product.name),
    })
  }
  return out
}

/* ------------------------------------------------------------------ 试新品类 */

/** 首饰上的图案：标题里有同一种就算一个系列。word 是写进私信的叫法 */
const MOTIFS: Array<{ key: string; test: RegExp; vn: string; en: string; zh: string }> = [
  { key: 'star', test: /ngôi sao|sao|stars?/, vn: 'ngôi sao', en: 'star', zh: '星星' },
  { key: 'butterfly', test: /bướm|butterfly/, vn: 'bướm', en: 'butterfly', zh: '蝴蝶' },
  { key: 'bow', test: /nơ|bows?|ribbon/, vn: 'nơ', en: 'bow', zh: '蝴蝶结' },
  { key: 'heart', test: /trái tim|tim|hearts?/, vn: 'trái tim', en: 'heart', zh: '爱心' },
  { key: 'moon', test: /trăng|moon/, vn: 'mặt trăng', en: 'moon', zh: '月亮' },
  { key: 'cloud', test: /mây|cloud/, vn: 'mây', en: 'cloud', zh: '云朵' },
  { key: 'clover', test: /cỏ (?:bốn|4|ba|3) lá|clover/, vn: 'cỏ bốn lá', en: 'clover', zh: '四叶草' },
  { key: 'cherry', test: /cherry|anh đào/, vn: 'cherry', en: 'cherry', zh: '樱桃' },
  { key: 'swan', test: /thiên nga|swan/, vn: 'thiên nga', en: 'swan', zh: '天鹅' },
  { key: 'cross', test: /thánh giá|thập (?:tự )?giá|cross/, vn: 'thánh giá', en: 'cross', zh: '十字架' },
  { key: 'pearl', test: /ngọc trai|pearls?/, vn: 'ngọc trai', en: 'pearl', zh: '珍珠' },
  { key: 'flower', test: /hoa|flowers?/, vn: 'hoa', en: 'flower', zh: '花朵' },
].map((item) => ({ ...item, test: new RegExp(`(?<!\\p{L})(?:${item.test.source})(?!\\p{L})`, 'u') }))

/** 标题里有哪些图案。「hoa tai」是耳环、「hoa văn」是花纹、「nơ bướm」是蝴蝶结，不能当成花、蝴蝶 */
export function motifsOf(title: string): string[] {
  const text = title.normalize('NFC').toLowerCase().replace(/hoa (?:tai|văn)/g, ' ').replace(/nơ bướm/g, 'nơ')
  return MOTIFS.filter((item) => item.test.test(text)).map((item) => item.key)
}

const TRY_VN = 'Chào {name}! Cảm ơn bạn đã đồng hành cùng {shop}, video bông tai của bạn bán rất tốt ❤️ Shop có mẫu {product}, cùng kiểu MOTIF với đôi bông tai bạn từng quay. Bạn có muốn quay thử mẫu này không? Không tiện cũng không sao, bạn nhắn shop một câu là được nhé!'
const TRY_EN = 'Hi {name}! Thank you for being with {shop}, your earring videos are selling really well ❤️ We have {product}, with the same MOTIF look as the earrings you filmed. Would you like to give it a try? No worries if not, just drop us a line!'
const TRY_ZH = (name: string, product: string, motif: string) => `你好 ${name}！谢谢你一直帮店里拍，你的耳环视频卖得很好。店里有款「${product}」，和你拍过的耳环一样是${motif}图案，愿不愿意试着拍拍看？不方便也没关系，说一声就行。`

/** 库存太少的不推：达人拍出来卖不了几件 */
export const TRY_NEW_MIN_STOCK = 10

export type TryNewPick = Omit<NewStylePick, 'listedDays'> & { motif: string }

/** 近 30 天耳环出单多、14 天内还在发，还没卖过项链 / 手链的老达人，配一款他拍过的图案 */
export function pickTryNew(input: SellerContactInput & {
  products: NewStyleProduct[]
  applied?: Map<string, Set<string>>
  taken?: Set<string>
  limit: number
}): TryNewPick[] {
  const { shop } = input
  const goods = input.products
    .filter((item) => item.status === 'live' && item.stock >= TRY_NEW_MIN_STOCK && ['necklace', 'bracelet'].includes(productKind(item.title)) && !LIVE_LINK.test(item.title) && !/^\s*hộp/i.test(item.title.normalize('NFC')))
    .map((item) => ({ ...item, name: styleName(item.title), motifs: motifsOf(item.title) }))
    .filter((item) => item.name && item.motifs.length)
    .sort((a, b) => (b.sold || 0) - (a.sold || 0) || (b.views || 0) - (a.views || 0) || (b.createdAt || 0) - (a.createdAt || 0))
  if (!goods.length) return []
  const vn = String(shop.region || '').toUpperCase() === 'VN'
  const out: TryNewPick[] = []
  for (const person of sellersToContact(input)) {
    if (out.length >= input.limit) break
    if (person.quiet >= COMEBACK_QUIET_DAYS[0] || input.taken?.has(person.id)) continue
    const filmed = new Set([...person.titles].filter((title) => productKind(title) === 'earring').flatMap(motifsOf))
    const done = new Set([...person.products, ...(input.applied?.get(person.id) || [])])
    const product = goods.find((item) => !sellsKind(person, item.title) && !done.has(item.productId) && item.motifs.some((key) => filmed.has(key)))
    if (!product) continue
    const motif = MOTIFS.find((item) => product.motifs.includes(item.key) && filmed.has(item.key))!
    const { name, video } = person
    out.push({
      creatorId: person.id, handle: video.creatorHandle, nickname: name, avatar: video.creatorAvatar, followers: video.followers || 0,
      orders: person.orders, gmv: person.gmv, productId: product.productId, product: product.name, motif: motif.zh,
      text: fillMessage((vn ? TRY_VN : TRY_EN).replace('MOTIF', vn ? motif.vn : motif.en), { name, handle: video.creatorHandle, shop: shop.name, product: product.name }),
      zh: TRY_ZH(name, product.name, motif.zh),
    })
  }
  return out
}
