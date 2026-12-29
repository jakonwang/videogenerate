import { goodsOf, type GoodsKind } from './creatorFit'

/**
 * 「告诉达人为什么要接」：按勾选的理由拼成一段话，发出去用店铺当地的语言，旁边给一份中文意思。
 * 只写有数据撑着的话：销量用真实订单往下取整，不承诺能赚多少。
 */
export type PitchReason = 'sold' | 'sample' | 'praise'
/** invite = 邀约（一组人看同一段话，不能写名字）；message = 私信新达人；old = 私信合作过的人 */
export type PitchKind = 'invite' | 'message' | 'old'
export type PitchLang = 'vi' | 'th' | 'id' | 'ms' | 'en'

const LANG: Record<string, PitchLang> = { VN: 'vi', TH: 'th', ID: 'id', MY: 'ms' }
export const pitchLang = (region?: string): PitchLang => (region ? LANG[String(region).toUpperCase()] || 'en' : 'vi')

type Copy = { open: Record<PitchKind, string>; praise: string; sold: string; sample: string; end: Record<PitchKind, string>; goods: Record<GoodsKind, string>; dot: string }
const COPY: Record<PitchLang | 'zh', Copy> = {
  vi: {
    open: {
      invite: 'Chào bạn! {shop} mời bạn hợp tác quảng bá sản phẩm với hoa hồng {commission}.',
      message: 'Chào {name}! {shop} mời bạn hợp tác bán {product}, hoa hồng {commission}.',
      old: 'Chào {name}! Cảm ơn bạn đã hợp tác với {shop}. Shop muốn giới thiệu với bạn {product}, hoa hồng {commission}.',
    },
    praise: 'Shop thấy video {goods} của bạn rất đẹp.', sold: 'Mẫu này đã có hơn {n} đơn trong 28 ngày qua.', sample: 'Shop gửi mẫu miễn phí.',
    end: { invite: 'Bạn xem lời mời và đăng ký giúp shop nhé, cảm ơn bạn!', message: 'Bạn muốn thử không?', old: 'Bạn muốn thử thì nhắn shop nhé!' },
    goods: { earring: 'bông tai', necklace: 'dây chuyền', bracelet: 'vòng tay', otherJewelry: 'trang sức' }, dot: '.',
  },
  th: {
    open: {
      invite: 'สวัสดีค่ะ! {shop} ขอชวนคุณร่วมโปรโมตสินค้า ค่าคอมมิชชัน {commission}',
      message: 'สวัสดีค่ะ {name}! {shop} ขอชวนคุณร่วมขาย {product} ค่าคอมมิชชัน {commission}',
      old: 'สวัสดีค่ะ {name}! ขอบคุณที่ร่วมงานกับ {shop} ทางร้านอยากแนะนำ {product} ค่าคอมมิชชัน {commission}',
    },
    praise: 'ทางร้านเห็นวิดีโอ{goods}ของคุณแล้ว สวยมากค่ะ', sold: 'รุ่นนี้มีมากกว่า {n} ออเดอร์ใน 28 วันที่ผ่านมา', sample: 'ทางร้านส่งสินค้าตัวอย่างให้ฟรี',
    end: { invite: 'ฝากดูคำเชิญและกดสมัครด้วยนะคะ ขอบคุณค่ะ', message: 'สนใจลองไหมคะ?', old: 'ถ้าสนใจลอง ทักร้านได้เลยค่ะ' },
    goods: { earring: 'ต่างหู', necklace: 'สร้อยคอ', bracelet: 'สร้อยข้อมือ', otherJewelry: 'เครื่องประดับ' }, dot: ',',
  },
  id: {
    open: {
      invite: 'Halo! {shop} mengajak kamu bekerja sama mempromosikan produk dengan komisi {commission}.',
      message: 'Halo {name}! {shop} mengajak kamu menjual {product}, komisi {commission}.',
      old: 'Halo {name}! Terima kasih sudah bekerja sama dengan {shop}. Kami ingin mengenalkan {product}, komisi {commission}.',
    },
    praise: 'Kami lihat video {goods} kamu bagus sekali.', sold: 'Model ini sudah mendapat lebih dari {n} pesanan dalam 28 hari terakhir.', sample: 'Kami kirim sampel gratis.',
    end: { invite: 'Silakan lihat undangannya dan daftar ya, terima kasih!', message: 'Mau coba?', old: 'Kalau mau coba, kabari kami ya!' },
    goods: { earring: 'anting', necklace: 'kalung', bracelet: 'gelang', otherJewelry: 'perhiasan' }, dot: '.',
  },
  ms: {
    open: {
      invite: 'Hai! {shop} menjemput anda bekerjasama mempromosikan produk dengan komisen {commission}.',
      message: 'Hai {name}! {shop} menjemput anda menjual {product}, komisen {commission}.',
      old: 'Hai {name}! Terima kasih kerana bekerjasama dengan {shop}. Kami ingin memperkenalkan {product}, komisen {commission}.',
    },
    praise: 'Kami lihat video {goods} anda sangat cantik.', sold: 'Model ini mendapat lebih daripada {n} pesanan dalam 28 hari lepas.', sample: 'Kami hantar sampel percuma.',
    end: { invite: 'Sila lihat jemputan dan daftar ya, terima kasih!', message: 'Nak cuba?', old: 'Kalau nak cuba, mesej kami ya!' },
    goods: { earring: 'subang', necklace: 'rantai leher', bracelet: 'gelang', otherJewelry: 'barang kemas' }, dot: ',',
  },
  en: {
    open: {
      invite: 'Hi! {shop} would like to work with you, with {commission} commission.',
      message: 'Hi {name}! {shop} would like you to try selling {product}, with {commission} commission.',
      old: 'Hi {name}! Thank you for working with {shop}. We would like to show you {product}, with {commission} commission.',
    },
    praise: 'We saw your {goods} video and it looks great.', sold: 'This style had more than {n} orders in the last 28 days.', sample: 'We send a free sample.',
    end: { invite: 'Please take a look at the invitation and join us, thank you!', message: 'Would you like to try it?', old: 'Message us if you would like to try it!' },
    goods: { earring: 'earring', necklace: 'necklace', bracelet: 'bracelet', otherJewelry: 'jewelry' }, dot: ',',
  },
  zh: {
    open: {
      invite: '你好！{shop} 邀请你一起推广商品，佣金 {commission}。',
      message: '{name} 你好！{shop} 想邀请你卖 {product}，佣金 {commission}。',
      old: '{name} 你好！谢谢你和 {shop} 合作过。想给你介绍 {product}，佣金 {commission}。',
    },
    praise: '我们看到你的{goods}视频，很好看。', sold: '这款近 28 天有 {n} 多单。', sample: '我们送免费样品。',
    end: { invite: '看看邀约，帮我们点一下报名，谢谢！', message: '想试试吗？', old: '想试的话给我们发消息！' },
    goods: { earring: '耳环', necklace: '项链', bracelet: '手链', otherJewelry: '首饰' }, dot: ',',
  },
}

/** 销量往下取两位：7137 → 7100，不会说多 */
export function soldFloor(sold: number | null | undefined): number {
  const value = Math.floor(Number(sold) || 0)
  if (value < 50) return 0
  const step = 10 ** (String(value).length - 2)
  return Math.floor(value / step) * step
}
const numberText = (value: number, dot: string) => String(value).replace(/\B(?=(\d{3})+$)/g, dot)

/** 一条理由对应的那句话；销量不够说的返回空 */
export function pitchLine(reason: PitchReason, lang: PitchLang | 'zh', sold?: number | null): string {
  const copy = COPY[lang]
  if (reason !== 'sold') return copy[reason]
  const n = soldFloor(sold)
  return n ? copy.sold.replace('{n}', numberText(n, copy.dot)) : ''
}

export function pitchText(input: { kind: PitchKind; lang: PitchLang | 'zh'; reasons: PitchReason[]; sold?: number | null }): string {
  const copy = COPY[input.lang]
  const line = (reason: PitchReason) => (input.reasons.includes(reason) ? pitchLine(reason, input.lang, input.sold) : '')
  // 「看到你的视频」每个人不一样，邀约一组人看同一段话，放不进去
  return [copy.open[input.kind], input.kind === 'invite' ? '' : line('praise'), line('sold'), line('sample'), copy.end[input.kind]].filter(Boolean).join(input.lang === 'zh' ? '' : ' ')
}

/** 自己改过的话：打开一条就补上那句，关掉就去掉那句，别的字不动 */
export function toggleLine(text: string, line: string, on: boolean): string {
  if (!line || text.includes(line) === on) return text
  return (on ? `${text.trimEnd()} ${line}` : text.replace(line, '')).replace(/ {2,}/g, ' ').trim()
}

/** 最近的视频在卖哪类首饰；看不出来就没有 */
export function praisedGoods(videos: Array<{ title: string; products: string[] }> | undefined): GoodsKind | undefined {
  for (const video of videos || []) {
    const kind = video.products.flatMap((name) => goodsOf(name))[0] || goodsOf(video.title)[0]
    if (kind) return kind
  }
  return undefined
}

/** 按人填「看到你的 {goods} 视频」；看不出他卖什么的，整句去掉 */
export function fillPraise(text: string, lang: PitchLang | 'zh', goods: GoodsKind | undefined): string {
  if (!text.includes('{goods}')) return text
  if (goods) return text.replaceAll('{goods}', COPY[lang].goods[goods])
  const clean = text.replace(COPY[lang].praise, '')
  // 句子被改过、认不出来了：至少别把 {goods} 原样发出去
  return clean.replaceAll('{goods}', '').replace(/ {2,}/g, ' ').trim()
}
