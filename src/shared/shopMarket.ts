/**
 * 每个国家的店铺不一样的地方：语言、币种、默认定价、图上固定的几句话。
 * 商家后台的网址按国家换（seller-xx.tiktok.com），见 seller-inventory/browser.ts 的 sellerOrigin。
 */
export const SHOP_MARKET_CODES = ['VN', 'TH', 'ID', 'MY', 'PH'] as const
/** 能自动上架、能做整套图的国家（美国站的重量尺寸单位和资料不一样，还不行） */
export type ShopMarket = (typeof SHOP_MARKET_CODES)[number]

export type ListingPricing = { rate: number; markup: number; shipping: number; roundTo: number }

export type ShopMarketInfo = {
  /** 中文名，写在提示里 */
  name: string
  country: string
  locale: string
  language: string
  people: string
  currency: string
  symbol: string
  /** 价格有没有小数 */
  decimals: 0 | 2
  /** 默认定价：汇率是 1 元人民币换多少当地钱，运费按越南的 15,000 盾折算，用户能改 */
  pricing: ListingPricing
  /** 只有一种规格时的规格名 */
  variant: string
  card: { brand: string; careTitle: string; care: string[]; policyTitle: string }
  /** 合照上的小字：几件一套、几种颜色 */
  set: (count: number) => string
  color: string
  style: string
  pieces: { necklace: string; bracelet: string; earring: string; ring: string; other: string }
}

export const SHOP_MARKETS: Record<ShopMarket, ShopMarketInfo> = {
  VN: {
    name: '越南', country: 'Vietnam', locale: 'vi-VN', language: 'Vietnamese', people: 'Vietnamese', currency: 'VND', symbol: '₫', decimals: 0,
    pricing: { rate: 3500, markup: 2.6, shipping: 15000, roundTo: 1000 },
    variant: 'Phân loại',
    card: { brand: 'Thương hiệu', careTitle: 'Bảo quản trang sức', care: ['Tránh nước hoa, mỹ phẩm và hóa chất', 'Tháo ra khi tắm, bơi hoặc vận động mạnh', 'Lau nhẹ bằng khăn mềm, khô sau khi đeo', 'Cất riêng trong hộp hoặc túi kín'], policyTitle: 'Chính sách bảo hành' },
    set: (count) => `Bộ ${count} món`, color: 'màu', style: 'mẫu',
    pieces: { necklace: 'dây chuyền', bracelet: 'lắc tay', earring: 'đôi bông tai', ring: 'nhẫn', other: '' },
  },
  TH: {
    name: '泰国', country: 'Thailand', locale: 'th-TH', language: 'Thai', people: 'Thai', currency: 'THB', symbol: '฿', decimals: 2,
    pricing: { rate: 4.8, markup: 2.6, shipping: 20, roundTo: 1 },
    variant: 'ตัวเลือก',
    card: { brand: 'แบรนด์', careTitle: 'การดูแลเครื่องประดับ', care: ['หลีกเลี่ยงน้ำหอม เครื่องสำอาง และสารเคมี', 'ถอดก่อนอาบน้ำ ว่ายน้ำ หรือออกกำลังกาย', 'เช็ดเบา ๆ ด้วยผ้านุ่มแห้งหลังสวมใส่', 'เก็บแยกในกล่องหรือถุงปิดสนิท'], policyTitle: 'นโยบายการรับประกัน' },
    set: (count) => `เซ็ต ${count} ชิ้น`, color: 'สี', style: 'แบบ',
    pieces: { necklace: 'สร้อยคอ', bracelet: 'สร้อยข้อมือ', earring: 'ต่างหู', ring: 'แหวน', other: '' },
  },
  ID: {
    name: '印尼', country: 'Indonesia', locale: 'id-ID', language: 'Indonesian', people: 'Indonesian', currency: 'IDR', symbol: 'Rp', decimals: 0,
    pricing: { rate: 2200, markup: 2.6, shipping: 9000, roundTo: 100 },
    variant: 'Variasi',
    card: { brand: 'Merek', careTitle: 'Perawatan perhiasan', care: ['Hindari parfum, kosmetik, dan bahan kimia', 'Lepas saat mandi, berenang, atau olahraga', 'Lap lembut dengan kain kering setelah dipakai', 'Simpan terpisah dalam kotak atau kantong tertutup'], policyTitle: 'Kebijakan garansi' },
    set: (count) => `Set ${count} pcs`, color: 'warna', style: 'model',
    pieces: { necklace: 'kalung', bracelet: 'gelang', earring: 'anting', ring: 'cincin', other: '' },
  },
  MY: {
    name: '马来西亚', country: 'Malaysia', locale: 'ms-MY', language: 'Malay', people: 'Malaysian', currency: 'MYR', symbol: 'RM', decimals: 2,
    pricing: { rate: 0.63, markup: 2.6, shipping: 2.6, roundTo: 0.1 },
    variant: 'Variasi',
    card: { brand: 'Jenama', careTitle: 'Penjagaan barang kemas', care: ['Elakkan minyak wangi, kosmetik dan bahan kimia', 'Tanggalkan ketika mandi, berenang atau bersukan', 'Lap lembut dengan kain kering selepas dipakai', 'Simpan berasingan dalam kotak atau beg tertutup'], policyTitle: 'Polisi jaminan' },
    set: (count) => `Set ${count} pcs`, color: 'warna', style: 'reka bentuk',
    pieces: { necklace: 'rantai leher', bracelet: 'gelang tangan', earring: 'anting-anting', ring: 'cincin', other: '' },
  },
  PH: {
    name: '菲律宾', country: 'the Philippines', locale: 'en-PH', language: 'English', people: 'Filipino', currency: 'PHP', symbol: '₱', decimals: 2,
    pricing: { rate: 8, markup: 2.6, shipping: 34, roundTo: 1 },
    variant: 'Variation',
    card: { brand: 'Brand', careTitle: 'Jewelry care', care: ['Keep away from perfume, cosmetics and chemicals', 'Take off before showering, swimming or sports', 'Wipe gently with a soft dry cloth after wearing', 'Store separately in a box or sealed pouch'], policyTitle: 'Warranty policy' },
    set: (count) => `Set of ${count}`, color: 'colors', style: 'designs',
    pieces: { necklace: 'necklace', bracelet: 'bracelet', earring: 'earrings', ring: 'ring', other: '' },
  },
}

const codeOf = (value: unknown) => String(value ?? '').trim().toUpperCase()
export const isShopMarket = (value: unknown): value is ShopMarket => (SHOP_MARKET_CODES as readonly string[]).includes(codeOf(value))
/** 以前的记录没写国家，都是越南 */
export const shopMarketOf = (value: unknown): ShopMarket => (isShopMarket(value) ? (codeOf(value) as ShopMarket) : 'VN')
export const shopMarket = (value: unknown): ShopMarketInfo => SHOP_MARKETS[shopMarketOf(value)]

/** 一个任务做好几个国家时，手填的售价、图上的字算哪个国家的：有越南按越南，没有就第一个 */
export const homeMarket = (markets: readonly string[]): ShopMarket => (markets.includes('VN') ? 'VN' : shopMarketOf(markets.find(isShopMarket)))

/** 价格按币种留小数：越南盾、印尼盾没有小数 */
export function roundPrice(value: unknown, market: unknown) {
  const amount = Math.max(0, Number(value) || 0)
  const unit = shopMarket(market).decimals ? 100 : 1
  return Math.round(amount * unit) / unit
}

export function marketPrice(value: number, market: unknown) {
  const { symbol, locale, decimals } = shopMarket(market)
  return `${symbol}${roundPrice(value, market).toLocaleString(decimals ? 'en-US' : locale, { maximumFractionDigits: decimals })}`
}

/** 手填的价格：有小数的币种，逗号是千分位；没有小数的，点和逗号都是千分位（199.000、199,000） */
export function parseMarketPrice(value: unknown, market: unknown) {
  const digits = String(value ?? '').replace(/[^\d.,]/g, '')
  if (!digits) return 0
  if (shopMarket(market).decimals) return roundPrice(digits.replace(/,(?=\d{3}(?!\d))/g, '').replace(',', '.'), market)
  const clean = /[.,]\d{3}(?!\d)/.test(digits) ? digits.replace(/[.,](?=\d{3}(?!\d))/g, '') : digits.replace(',', '.')
  return roundPrice(clean, market)
}
