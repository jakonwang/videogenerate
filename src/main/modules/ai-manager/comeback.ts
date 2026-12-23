/**
 * 请停更的出单达人再拍：成交大多靠达人视频，出过单的人停了比找新人更可惜。
 * 这里只挑人、写私信；每店每天几位、能不能自己发由设置定（默认先等你批准）。
 */
import type { CreatorHubVideo } from '../../../shared/creatorHub'
import { fillMessage, MESSAGE_LIMIT_BEFORE_REPLY, MESSAGE_QUIET_DAYS } from '../../../shared/creatorOutreach'

const DAY = 86_400_000
export const COMEBACK_MIN_ORDERS = 20
/** 停更不到 14 天算正常间隔；超过 120 天多半不做了 */
export const COMEBACK_QUIET_DAYS = [14, 120] as const

const MESSAGE_VN = 'Chào {name}! Video bạn làm cho {shop} bán rất tốt, shop cảm ơn bạn nhiều ❤️ Dạo này shop có mẫu {product} đang bán chạy, bạn có muốn quay thêm video không? Bạn thích mẫu nào thì nhắn shop nhé!'
const MESSAGE_VN_PLAIN = 'Chào {name}! Video bạn làm cho {shop} bán rất tốt, shop cảm ơn bạn nhiều ❤️ Dạo này bạn có muốn quay thêm video cho shop không? Bạn thích mẫu nào thì nhắn shop nhé!'
const MESSAGE_EN = 'Hi {name}! The videos you made for {shop} sold really well, thank you so much ❤️ Our {product} is selling fast right now. Would you like to film another video? Just message us which style you like!'
const MESSAGE_EN_PLAIN = 'Hi {name}! The videos you made for {shop} sold really well, thank you so much ❤️ Would you like to film another video for us? Just message us which style you like!'
const ZH = (name: string, product?: string) => `你好 ${name}！你给店里拍的视频卖得很好，谢谢你。${product ? `最近「${product}」这款正好卖，` : ''}想不想再拍一条？喜欢哪款告诉我们。`

type Video = Pick<CreatorHubVideo, 'shopId' | 'itemId' | 'creatorId' | 'creatorHandle' | 'creatorNickname' | 'creatorAvatar' | 'followers' | 'postedAt' | 'orders' | 'gmv' | 'productIds' | 'productTitles'>
export type ComebackPick = { creatorId: string; handle: string; nickname: string; avatar?: string; followers: number; orders: number; gmv: number; quietDays: number; product?: string; text: string; zh: string }

/** 自己的号：软件发过的视频至少对上 3 条才算；只对上一条多半是视频编号认错了 */
export function ownHandlesOf(videos: Array<Pick<Video, 'itemId' | 'creatorHandle'>>, posted: Set<string>) {
  const hits = new Map<string, Set<string>>()
  for (const video of videos) {
    if (!posted.has(video.itemId)) continue
    const handle = video.creatorHandle.toLowerCase()
    hits.set(handle, (hits.get(handle) ?? new Set()).add(video.itemId))
  }
  return new Set([...hits].filter(([, ids]) => ids.size >= 3).map(([handle]) => handle))
}

/** 给老达人发私信前都要看的：几个店一起看，别打扰 */
export type SellerContactInput = {
  shop: { id: string; name: string; region?: string }
  /** 所有店的视频：在别的店还在发的不算停更 */
  videos: Video[]
  /** 自己的号 */
  ownHandles: Set<string>
  /** 拉黑、C 级、手上还有样品没发视频的（那些走催视频） */
  excluded: Set<string>
  /** 在复投名单里、但已经不够条件的：请再拍时排后面 */
  later?: Set<string>
  marks: Map<string, { messagedAt?: number; messages: number }>
  /** 最近 7 天还在聊的 */
  talking: Set<string>
  now: number
}
const KINDS: Array<[string, RegExp]> = [
  ['phone', /điện thoại|ốp lưng|phone|手机/i], ['hair', /kẹp tóc|cài tóc|băng đô|buộc tóc|hair|发夹|发饰/i],
  ['earring', /bông tai|khuyên tai|hoa tai|earring|耳/i], ['anklet', /lắc chân|anklet|脚链/i], ['bracelet', /vòng tay|lắc tay|bracelet|手链|手镯/i],
  ['necklace', /dây chuyền|vòng cổ|mặt dây|necklace|项链/i], ['ring', /nhẫn|\brings?\b|戒指/i],
]
/** 从商品名认品类；认不出是空：只和同样认不出的算一类 */
export const productKind = (title: string) => KINDS.find(([, test]) => test.test(title.normalize('NFC')))?.[0] || ''
/** 只推他卖过的品类：拍耳环的不推手机挂链 */
export const sellsKind = (person: { titles: Set<string> }, title: string) => [...person.titles].some((item) => productKind(item) === productKind(title))

/** products：近 30 天给这个店拍过的商品；titles：这些商品的名字 */
export type SellerContact = { id: string; name: string; video: Video; orders: number; gmv: number; quiet: number; products: Set<string>; titles: Set<string> }

/** 近 30 天在这个店带来 20 单以上、现在可以私信的达人，成交多的在前。停更和还在发的都在里面，由调用方按 quiet（几天没发）分 */
export function sellersToContact(input: SellerContactInput): SellerContact[] {
  const { shop, now } = input
  type Own = { orders: number; gmv: number; video: Video; products: Set<string>; titles: Set<string> }
  const people = new Map<string, { last: number; shops: Map<string, Own> }>()
  for (const video of input.videos) {
    const key = video.creatorHandle.toLowerCase()
    const person = people.get(key) ?? { last: 0, shops: new Map<string, Own>() }
    people.set(key, person)
    person.last = Math.max(person.last, video.postedAt)
    const own = person.shops.get(video.shopId) ?? { orders: 0, gmv: 0, video, products: new Set<string>(), titles: new Set<string>() }
    person.shops.set(video.shopId, own)
    own.orders += video.orders || 0
    own.gmv += video.gmv || 0
    if (video.postedAt > own.video.postedAt) own.video = video
    for (const id of video.productIds) own.products.add(String(id))
    for (const title of video.productTitles || []) own.titles.add(title)
  }
  const out: SellerContact[] = []
  for (const [handle, person] of people) {
    const mine = person.shops.get(shop.id)
    // 几个店都带过货的，只由卖得最多的那个店联系
    if (!mine || [...person.shops].some(([id, row]) => id !== shop.id && (row.gmv > mine.gmv || (row.gmv === mine.gmv && id < shop.id)))) continue
    const id = mine.video.creatorId
    const mark = input.marks.get(id)
    if (mine.orders < COMEBACK_MIN_ORDERS) continue
    if (!/^\d+$/.test(id) || input.ownHandles.has(handle) || input.excluded.has(id) || input.talking.has(id)) continue
    if (mark && (mark.messages >= MESSAGE_LIMIT_BEFORE_REPLY || (mark.messagedAt && now - mark.messagedAt < MESSAGE_QUIET_DAYS * DAY))) continue
    out.push({ id, name: mine.video.creatorNickname || mine.video.creatorHandle, video: mine.video, orders: mine.orders, gmv: mine.gmv, quiet: (now - person.last) / DAY, products: mine.products, titles: mine.titles })
  }
  return out.sort((a, b) => b.gmv - a.gmv)
}

/** 商品标题里给搜索用的尾巴去掉，私信里读着像人话 */
export const plainTitle = (title: string) => title.replace(/\s+(cho nữ|thiết kế|phong cách|phụ kiện|for women)(?=[\s,]|$).*$/i, '')

export function pickComeback(input: SellerContactInput & { inStock: (productId: string) => boolean; limit: number }): ComebackPick[] {
  const { shop } = input
  const hot = new Map<string, { gmv: number; title: string }>()
  for (const video of input.videos) {
    // 一条视频挂好几个商品时分不清是谁卖的，只算挂一个的
    if (video.shopId !== shop.id || video.productIds.length !== 1 || !video.productTitles?.[0]) continue
    const id = String(video.productIds[0])
    const item = hot.get(id) ?? { gmv: 0, title: video.productTitles[0] }
    item.gmv += video.gmv || 0
    hot.set(id, item)
  }
  const hotList = [...hot].filter(([id, item]) => item.gmv > 0 && input.inStock(id)).sort((a, b) => b[1].gmv - a[1].gmv).slice(0, 10)
  const vn = String(shop.region || '').toUpperCase() === 'VN'
  return sellersToContact(input)
    .filter((item) => item.quiet >= COMEBACK_QUIET_DAYS[0] && item.quiet <= COMEBACK_QUIET_DAYS[1])
    .sort((a, b) => Number(input.later?.has(a.id) || false) - Number(input.later?.has(b.id) || false))
    .slice(0, Math.max(0, input.limit))
    .map((item) => {
      const title = hotList.find(([productId, hot]) => !item.products.has(productId) && sellsKind(item, hot.title))?.[1].title
      const product = title ? plainTitle(title) : undefined
      const { name, video } = item
      return {
        creatorId: item.id, handle: video.creatorHandle, nickname: name, avatar: video.creatorAvatar, followers: video.followers || 0,
        orders: item.orders, gmv: item.gmv, quietDays: Math.floor(item.quiet), product,
        text: fillMessage(vn ? (product ? MESSAGE_VN : MESSAGE_VN_PLAIN) : product ? MESSAGE_EN : MESSAGE_EN_PLAIN, { name, handle: video.creatorHandle, shop: shop.name, product }),
        zh: ZH(name, product ? fillMessage('{product}', { product }) : undefined),
      }
    })
}
