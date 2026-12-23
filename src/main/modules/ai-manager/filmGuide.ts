/**
 * 好片当拍摄参考：某款有条视频出单好，就告诉答应拍、已寄样的达人「照着谁的哪条拍 + 三点怎么拍」。
 * 只用平台上公开的视频；只写话，发不发走原来的催视频 / 请拍新款 / 回消息。
 * 私信里带网址会被发送前的检查拦下（messageProblem），所以话里写账号、日期和标题，网址只给你核对。
 */
import type { CreatorHubVideo } from '../../../shared/creatorHub'
import { messageProblem, regionOffset } from '../../../shared/creatorOutreach'
import { dayText } from '../../../shared/creatorReply'
import { productKind } from './comeback'

/** 出过这么多单才算好片 */
export const REFERENCE_MIN_ORDERS = 5

type Video = Pick<CreatorHubVideo, 'itemId' | 'creatorHandle' | 'title' | 'postedAt' | 'orders' | 'productIds' | 'productTitles'>
export type FilmGuide = { itemId: string; url: string; handle: string; orders: number; text: string; zh: string }

const TIPS: Record<string, { vn: string; en: string; zh: string }> = {
  earring: {
    vn: '1) mở đầu quay cận tai đang đeo để thấy rõ mẫu; 2) xoay nhẹ đầu ở chỗ đủ sáng; 3) quay thêm lúc cầm trên tay để thấy kích thước thật',
    en: '1) start with a close-up of the earring being worn; 2) turn your head slowly in good light; 3) show it in your hand so the real size is clear',
    zh: '1）开头先给戴着的耳朵近景，看清款式；2）在亮的地方慢慢转头；3）再拿在手上拍，看得出真实大小',
  },
  necklace: {
    vn: '1) mở đầu quay cận mặt dây đang đeo trên cổ; 2) lùi ra để thấy độ dài dây khi mặc đồ hằng ngày; 3) cầm mặt dây trên tay để thấy kích thước thật',
    en: '1) start with a close-up of the pendant being worn; 2) step back so the chain length shows with an everyday outfit; 3) hold the pendant so the real size is clear',
    zh: '1）开头先给戴着的吊坠近景；2）再拉远，看清链子长度和日常穿搭；3）把吊坠拿在手上，看得出真实大小',
  },
  bracelet: {
    vn: '1) mở đầu quay cận cổ tay đang đeo; 2) xoay nhẹ cổ tay ở chỗ đủ sáng; 3) quay lúc tự đeo và chỉnh độ rộng',
    en: '1) start with a close-up on the wrist; 2) turn your wrist slowly in good light; 3) show how to put it on and adjust it',
    zh: '1）开头先给手腕戴着的近景；2）在亮的地方慢慢转手腕；3）拍一下怎么戴、怎么调松紧',
  },
  anklet: {
    vn: '1) mở đầu quay cận cổ chân đang đeo; 2) đi vài bước để thấy lắc chuyển động; 3) quay lúc tự đeo và chỉnh độ rộng',
    en: '1) start with a close-up on the ankle; 2) take a few steps so it moves; 3) show how to put it on and adjust it',
    zh: '1）开头先给脚踝戴着的近景；2）走几步，看得出晃动；3）拍一下怎么戴、怎么调松紧',
  },
  ring: {
    vn: '1) mở đầu quay cận ngón tay đang đeo; 2) xoay nhẹ bàn tay ở chỗ đủ sáng; 3) quay lúc đeo vào và chỉnh cỡ',
    en: '1) start with a close-up on the finger; 2) turn your hand slowly in good light; 3) show how it goes on and adjusts',
    zh: '1）开头先给手指戴着的近景；2）在亮的地方慢慢转手；3）拍一下怎么戴上、怎么调大小',
  },
}

/** 同一款的好片：先按商品编号，再按款号（一个链接只有一个款号时才算，不然分不清是哪款） */
export type ReferenceBook = { find: (productId: string, notHandle?: string) => Video | undefined }
export function referenceBook(videos: Video[], codes: Map<string, string[]>): ReferenceBook {
  const byKey = new Map<string, Video[]>()
  const codeOf = (productId: string) => { const list = codes.get(productId); return list?.length === 1 ? `#${list[0]}` : '' }
  for (const video of videos) {
    // 一条挂好几个商品，分不清拍的是哪款
    if (video.orders < REFERENCE_MIN_ORDERS || video.productIds.length !== 1 || !/^\d{15,22}$/.test(video.itemId) || !/^[\w.]{2,24}$/.test(video.creatorHandle)) continue
    const id = String(video.productIds[0])
    for (const key of [id, codeOf(id)]) if (key) byKey.set(key, [...(byKey.get(key) || []), video])
  }
  for (const list of byKey.values()) list.sort((a, b) => b.orders - a.orders)
  return {
    find(productId, notHandle = '') {
      const mine = notHandle.replace(/^@/, '').toLowerCase()
      const other = (list?: Video[]) => list?.find((video) => video.creatorHandle.toLowerCase() !== mine)
      return other(byKey.get(productId)) || other(byKey.get(codeOf(productId)))
    },
  }
}

export function filmGuide(video: Video, region?: string): FilmGuide | null {
  const tips = TIPS[productKind(video.productTitles?.[0] || '')]
  if (!tips) return null
  const vn = String(region || '').toUpperCase() === 'VN'
  const at = `@${video.creatorHandle}`
  const day = dayText(video.postedAt, regionOffset(region))
  // 标题是达人写的：只当名字引用，去掉标签、括号和换行
  const caption = video.title.replace(/#\S+/g, ' ').replace(/[{}"“”<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim()
  const write = (name: string) => vn
    ? `Bạn có thể tham khảo video đang bán tốt của ${at}, đăng ngày ${day}${name ? ` ("${name}")` : ''}. Gợi ý quay: ${tips.vn}. Bạn cứ quay theo phong cách của mình nhé!`
    : `For reference, this video is selling well: ${at}, posted on ${day}${name ? ` ("${name}")` : ''}. Filming tips: ${tips.en}. Feel free to film it in your own style!`
  const text = [write(caption), write('')].find((item) => !messageProblem(item, 1000))
  if (!text) return null
  return {
    itemId: video.itemId, url: `https://www.tiktok.com/${at}/video/${video.itemId}`, handle: video.creatorHandle, orders: video.orders, text,
    zh: `可以参考 ${at} ${day} 发的那条视频，卖得不错。怎么拍：${tips.zh}。按你自己的风格拍就好。`,
  }
}

/** 给你核对用的一句：不会发给达人 */
export const guideNote = (guide: FilmGuide) => `参考视频（${guide.orders} 单）：${guide.url}`
