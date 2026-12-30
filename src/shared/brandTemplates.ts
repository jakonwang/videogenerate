/**
 * 一键上新 · 品牌模板：先填一次品牌资料（Logo、礼盒、保修），再选场景模板，批量给商品出整套主图和详情长图。
 * 商品由 AI 按参考图放进真实光影的场景，品牌名、款名、参数由程序排版（字不会写错，改字不扣点）。
 * 这里放类型、内置模板、提示词和纯函数；跑流程在 src/main/modules/brand-templates。图上的字用店铺所在国家的语言，没写国家的老记录都是越南。
 */
import { parseLooseJson } from './looseJson'
import { shopMarket, type ShopMarket } from './shopMarket'
import { cautiousSizeMm, productSizeRule } from './productSize'
import { buildLineupAnalyzeRules, type BrandLineup, type BrandSpecValue } from './brandLineup'

export const BRAND_MAX_ITEMS = 20
export const BRAND_MAX_REFS = 3
/** 一个商品最多几张首图（第一张进主图，其余留着换） */
export const BRAND_MAX_COVERS = 3
export const BRAND_MAX_SPECS = 8

export const BRAND_SHOTS = ['cover', 'wear', 'hold', 'macro'] as const
export type BrandShot = (typeof BRAND_SHOTS)[number]
/** 界面上能选的是上面四种；下面几种按颜色、件数、礼盒自动加：合照、每种一张、套装里每件一张、商品+礼盒 */
export type BrandShotKind = BrandShot | 'group' | 'option' | 'part' | 'gift'
export const BRAND_CATEGORIES = ['necklace', 'bracelet', 'earring', 'ring', 'other'] as const
export type BrandCategory = (typeof BRAND_CATEGORIES)[number]

export type BrandTemplate = {
  id: string
  /** 自己做的模板才有名字；内置模板的名字在语言文件里 */
  name?: string
  builtin: boolean
  scene: string
  /** 佩戴 / 手持图的背景和光线 */
  mood: string
  /** 自己做的模板：场景底图，出图时一起给 AI 参考 */
  scenePath?: string
  /** 首图是真人佩戴近景，不是台面静物；品牌字只在角落放小字，不放礼盒 */
  worn?: boolean
  createdAt: number
}

const builtin = (id: string, scene: string, mood: string): BrandTemplate => ({ id, builtin: true, scene, mood, createdAt: 0 })
export const BUILTIN_BRAND_TEMPLATES: BrandTemplate[] = [
  // 2026-12-30 按店里点击率定的首选：像随手拍的生活照，深色头发、灰墙、黑毛衣衬着，图上不放字
  {
    ...builtin(
      'life',
      'an everyday home. The product rests on a dark charcoal wool sweater laid on a wooden table, soft daylight from a window at the side, real contact shadows.',
      'an ordinary room or a plain mid-grey wall, softly out of focus, real daylight from one side',
    ),
    worn: true,
  },
  // 2026-12-26 用户认可的高级感：米白真丝、窗边柔光，品牌字小、礼盒放桌上或角落小圆图
  {
    ...builtin(
      'luxe',
      'quiet luxury still life. The product rests on smooth ivory silk satin with a few soft broad folds and a flat calm area under it, one large soft window light from the left, warm neutral palette, real soft contact shadows.',
      'bright softly blurred ivory-white background, one large soft daylight window from the left, ivory silk clothing',
    ),
    worn: true,
  },
  // 2026-12-22 按店里 166 个商品 60 天的点击率定的：前 28 名首图全是真人佩戴近景、深灰底，没有相框和大字
  {
    ...builtin(
      'worn',
      'dark and moody. The product rests on deep charcoal matte velvet with very soft broad folds, background falling into near-black shadow. One crisp narrow light from upper left makes the metal and stones flash, real contact shadows.',
      'a plain blue-grey wall softly out of focus, soft diffused cool-neutral window light',
    ),
    worn: true,
  },
  builtin(
    'burgundy',
    'saturated jewel-tone luxury. The product rests on rich deep plum-burgundy silk satin with a few large sculptural folds framing it and a smooth flat area under it. Crisp directional light, strong color contrast between the dark silk and the bright product, sparkling clear stones, real contact shadows.',
    'deep plum-burgundy plain backdrop falling into shadow, crisp warm directional light',
  ),
  builtin(
    'velvet',
    'luxury boutique at evening. The product rests on deep mocha-taupe matte velvet with very soft broad folds, background falling into rich dark brown shadow. A single narrow warm spotlight from upper left makes the metal and stones glow with crisp controlled highlights; low-key, elegant, not black.',
    'dark mocha-brown plain backdrop, low-key warm spotlight from upper left',
  ),
  builtin(
    'stone',
    'fine-jewelry campaign still life. The product rests on a smooth warm ivory limestone slab with a low rounded step, matte plaster wall behind in pale warm greige. One low side sunlight beam makes long soft real shadows and a gentle diagonal light patch; precise contact shadows under every part.',
    'pale warm greige plaster backdrop, low morning sunlight with soft diagonal shadows',
  ),
  builtin(
    'crystal',
    'airy high-key luxury. The product rests on a frosted translucent glass plate over a pearl-white surface, with very faint lilac, blush and aqua light refractions like sunlight through a crystal, soft clean reflection of the product in the glass, lots of white space.',
    'pearl-white airy backdrop with very faint lilac and aqua light, bright soft window light',
  ),
  builtin(
    'sage',
    'quiet botanical luxury. The product rests on a deep sage-green matte ceramic tray with a softly rounded edge on a slightly darker green linen surface, soft leaf shadows falling across the background only, warm directional light, strong but calm contrast between the green and the bright product, real contact shadows.',
    'deep muted sage-green plain backdrop, warm directional light with faint leaf shadows',
  ),
]
export const isLifeTemplate = (id: string) => id === 'life'

/** 生活照首图：每个品类几种拍法，换着用，店里的首图才不会全一样 */
export const LIFE_LOOKS: Record<BrandCategory, Array<{ id: string; scene: string }>> = {
  bracelet: [
    { id: 'window', scene: 'Daily outfit photo by a window: she raises one forearm in front of herself, soft daylight from the side. Behind the wrist her long dark brown hair and a cream blouse, a little out of focus; the dark hair makes the metal stand out.' },
    { id: 'grey', scene: 'Quick photo indoors against a plain mid-grey wall: the forearm comes out of a black knitted sleeve, one direct small light like a phone flash, cool neutral color, the jewelry sparkles clearly against skin and black.' },
    { id: 'cafe', scene: 'Photo taken across a cafe table: the hand loosely holds a clear glass of iced drink, the wrist turned to the camera, warm daylight from a window, wooden table and a dark blurred room behind.' },
  ],
  earring: [
    { id: 'hairdark', scene: 'Close side view of one ear, jaw corner and upper neck, long dark brown hair tucked behind the ear and filling the background, soft daylight from the front side. The camera is so close that the ear lobe and earring are the subject: the ear fills about 75% of the frame height and its top may be cut off. One earring hangs from the lobe near the centre.' },
    { id: 'pinch', scene: 'Very close side view against a plain blue-grey wall: one ear filling about 65% of the frame height, jaw corner and upper neck, dark hair tucked behind the ear. She wears one earring on the lobe, and beside it her thumb and index finger hold the matching second earring up to the camera, sharp, only slightly larger because it is closer. Exactly these two earrings are visible.' },
    { id: 'greywall', scene: 'Close-up by a friend against a plain light-grey wall, body turned three-quarters away, dark hair in a loose low bun with a few loose strands, a black knitted collar just showing at the bottom edge. The camera is close: the ear fills about 65% of the frame height and one earring hangs near the centre.' },
  ],
  necklace: [
    { id: 'collar', scene: 'Tight close-up of the hollow between the collarbones by a window, only the lower neck and collarbones in the frame, dark hair over one shoulder, a modest black crew or square neckline along the bottom edge. The fine chain falls in a natural V on bare skin and the pendant lies flat between the collarbones, near the centre. The camera is so close that the frame is about 13 cm wide in reality.' },
    { id: 'knit', scene: 'Tight close-up of only the lower neck and upper chest, the frame about 14 cm wide in reality, against a plain mid-grey wall, a dark charcoal V-neck knit, one direct small light like a phone flash. The chain lies on the skin inside the V of the neckline and the pendant sparkles near the centre; nothing covers it.' },
    { id: 'mirror', scene: 'Tight close-up of the lower neck and collarbones in warm evening room light, the frame about 14 cm wide in reality, the head turned slightly away, dark hair behind the shoulders, a modest dark satin blouse with an open collar. Two fingertips lightly touch the chain well above the pendant; the pendant is uncovered, near the centre and catches the light.' },
  ],
  ring: [
    { id: 'darksleeve', scene: 'Close-up of one relaxed hand resting on a black knitted sleeve, fingers slightly curled, daylight from the side, dark background. The ring on the ring finger is near the centre with its ornament facing the camera.' },
    { id: 'cup', scene: 'Photo taken across a table: the hand loosely holds a dark ceramic coffee cup, the back of the fingers to the camera, window light, dark blurred room behind. The ring on the ring finger faces the camera near the centre; the camera is close to the fingers.' },
    { id: 'sunlit', scene: 'Close-up of one hand held up in front of long dark hair, back of the hand to the camera, fingers relaxed and gently together, one beam of real sunlight making the ring on the ring finger flash near the centre.' },
  ],
  other: [
    { id: 'window', scene: 'The product is worn or held the way it is meant to be used, close to the camera, by a window with soft side daylight, dark hair and a cream blouse out of focus behind it.' },
    { id: 'grey', scene: 'The product is worn or held the way it is meant to be used, close to the camera, against a plain mid-grey wall with a black knitted sleeve, one direct small light like a phone flash.' },
    { id: 'cafe', scene: 'The product is worn or held the way it is meant to be used, close to the camera, at a wooden cafe table with warm window light and a dark blurred room behind.' },
  ],
}
/** 这个商品的第几张首图用哪种拍法；seed 挨着的商品会轮到不同的 */
export function pickLifeLook(category: BrandCategory, seed: number, wanted: readonly string[] = []): string {
  const all = LIFE_LOOKS[category] || LIFE_LOOKS.other
  const allowed = all.filter((look) => wanted.includes(look.id))
  const looks = allowed.length ? allowed : all
  return looks[Math.abs(Math.round(seed)) % looks.length].id
}

export const isWornTemplate = (id: string) => BUILTIN_BRAND_TEMPLATES.some((template) => template.id === id && template.worn)

export type BrandKit = {
  brandName: string
  /** 首图上的品牌字图片（白底或透明底）；没有就用字体排品牌名 */
  wordmarkPath?: string
  /** 完整 Logo，放在参数卡和保养页 */
  logoPath?: string
  giftBoxPath?: string
  /** 品牌主色，用在详情标题上 */
  accent: string
  /** 用户填的保修换货规则（可以写中文） */
  policy: string
  /** 图上用的越南语 */
  policyVi: string
  /** 其他国家图上用的，第一次用到时翻好存着；改了规则就清掉重翻 */
  policyBy?: Partial<Record<ShopMarket, string>>
  updatedAt: number
}
export const DEFAULT_BRAND_ACCENT = '#97745f'
export const emptyBrandKit = (): BrandKit => ({ brandName: '', accent: DEFAULT_BRAND_ACCENT, policy: '', policyVi: '', updatedAt: 0 })

export type BrandSpec = { label: string; value: string }
/** 图上的字，用店铺所在国家的语言，可以手改 */
export type BrandCopy = {
  name: string
  moodTitle: string
  moodText: string
  craftTitle: string
  craftText: string
  specs: BrandSpec[]
}

export type BrandBox = { x: number; y: number; w: number; h: number }
export type BrandShotState = {
  status: 'pending' | 'running' | 'done' | 'failed'
  shot: BrandShotKind
  templateId: string
  /** 画的是哪一种颜色 / 款；不写就是第一种 */
  optionId?: string
  /** 套装里的第几件 */
  part?: number
  /** AI 出的底图（没有字） */
  path?: string
  /** 用自己的账号出的（ChatGPT）；平台出的不写 */
  ownModel?: string
  error?: string
  /** 和参考图比对：warn = 商品可能变样，要人看 */
  check?: 'ok' | 'warn'
  note?: string
  /** 商品主体在底图里的位置（0–1），排版时据此放大 */
  box?: BrandBox
  /** 贴的真实商品（首图、细节图），不是 AI 画的 */
  real?: boolean
  /** 真人图比对没过自动重画了几次 */
  tries?: number
  /** 自动重画时：上一张哪里不对，写进提示词 */
  fix?: string
  /** 首饰太小、放大单独重画过 */
  zoomed?: boolean
  /** 生活照用的哪种拍法 */
  look?: string
  /** 核对没过，但人看过说可以用 */
  accepted?: boolean
}
/** 拦下：核对没过、没核对成，人也没点头的，不进店铺。贴的真实商品只看有没有挑出毛病 */
export const isHeldShot = (state: BrandShotState) => state.status === 'done' && !state.accepted && (state.real ? state.check === 'warn' : state.check !== 'ok')
const heldKeys = (item: Pick<BrandItem, 'shots'>) => Object.entries(item.shots).filter(([, state]) => isHeldShot(state)).map(([key]) => key)
/** 能进店铺的图：以前排好版的也再挡一次 */
export const usableOutputs = (item: Pick<BrandItem, 'shots' | 'outputs'>) => {
  const held = new Set(heldKeys(item))
  return item.outputs.filter((output) => !held.has(output.key))
}
/** 重画时只留「画什么」，结果清掉 */
export const freshShot = (state: BrandShotState): BrandShotState => ({ status: 'pending', shot: state.shot, templateId: state.templateId, ...(state.optionId ? { optionId: state.optionId } : {}), ...(state.part === undefined ? {} : { part: state.part }), ...(state.look ? { look: state.look } : {}) })

/** 佩戴 / 手持图比对没过，最多自动重画几次 */
export const BRAND_AUTO_RETRY = 2

/** 店铺里正在卖的商品 */
export type BrandLiveRef = { shopKey: string; shopName: string; region: string; productId: string }
export type BrandLiveRow = { productId: string; name: string; thumb: string; sku: string; swapped?: boolean; /** 换不了：info = 缺必填资料，draft = 有没提交完的修改 */ block?: 'info' | 'draft' }
/** review = 已提交，等 TikTok 审核；done = 店铺里已经是新图；restored = 已提交换回原图 */
export type BrandLiveSwap = { status: 'queued' | 'running' | 'review' | 'done' | 'failed' | 'restored'; keepOld: boolean; at: number; error?: string; checkedAt?: number; /** 同一次点「换到店铺」的算一批 */ batch?: string; submittedAt?: number }
/** 操作记录里的一次换图 */
export type BrandSwapRecord = { batch: string; shopKey: string; productId: string; name: string; beforeImage?: string; afterImage?: string; status: BrandLiveSwap['status']; at: number; submittedAt?: number; restoredAt?: number; error?: string; canRestore: boolean }

export type BrandSellerImage = { uri: string; width: number; height: number; url?: string }
export const BRAND_LIVE_MAX_MAIN = 9
export const BRAND_LIVE_MAX_DETAIL = 30
export const BRAND_LIVE_MAX_HTML = 10_000

/** 新图在前，原来的接在后面（TikTok 主图最多 9 张） */
export function mergeLiveImages(next: BrandSellerImage[], old: BrandSellerImage[], keepOld: boolean): BrandSellerImage[] {
  const seen = new Set<string>()
  return [...next, ...(keepOld ? old : [])].filter((image) => image.uri && !seen.has(image.uri) && seen.add(image.uri)).slice(0, BRAND_LIVE_MAX_MAIN)
}

/** 详情：原来的文字一个不动留在最上面，接着新图，最后是原来的图（可选） */
export function mergeLiveDescription(html: string, next: BrandSellerImage[], keepOld: boolean): string {
  const oldImages = html.match(/<img\b[^>]*>/gi) || []
  let words = html.replace(/<img\b[^>]*>/gi, '')
  for (let before = ''; before !== words; ) {
    before = words
    words = words.replace(/<(p|div|span|strong|b|em|figure|li|ul|ol)\b[^>]*>(?:\s|&nbsp;|<br\s*\/?>)*<\/\1>/gi, '')
  }
  let out = words.trim() + next.map((image) => `<img src="${image.url}" width="${image.width}" height="${image.height}">`).join('')
  if (next.length > BRAND_LIVE_MAX_DETAIL || out.length > BRAND_LIVE_MAX_HTML) throw new Error('原来的详情文字太长，加上新图超过 TikTok 的限制，请到商家后台删短一点')
  let count = next.length
  for (const image of keepOld ? oldImages : []) {
    if (count >= BRAND_LIVE_MAX_DETAIL || out.length + image.length > BRAND_LIVE_MAX_HTML) break
    out += image
    count += 1
  }
  return out
}

export type BrandOutput = { key: string; kind: 'main' | 'detail'; path: string }
/** confirm = 认出好几种颜色或成套，等人看一眼再出图 */
export type BrandItemStatus = 'confirm' | 'queued' | 'running' | 'done' | 'partial' | 'failed'

export type BrandItem = {
  id: string
  draftId?: string
  productId?: string
  live?: BrandLiveRef
  /** 图上的字给哪个国家的买家看；没写 = 越南 */
  market?: ShopMarket
  liveSwap?: BrandLiveSwap
  name: string
  /** 上架草稿或店铺里的规格值（带规格图） */
  values?: BrandSpecValue[]
  /** 这个链接里有几种颜色、几件一套；老的没有，按一件商品算 */
  lineup?: BrandLineup
  /** 等人确认颜色和件数，还没开始出图 */
  awaiting?: boolean
  /** 下单时选的模板和图，改颜色件数后按它重排 */
  wants?: { templateIds: string[]; shots: BrandShot[]; looks?: string[] }
  /** 不停下来等确认颜色件数 */
  auto?: boolean
  /** 一键上新里的哪一条 */
  launchItemId?: string
  /** 用户给的图最多 6 张，后面是规格图 */
  sourceImages: string[]
  /** 「我的款式」里的实拍图，找到就照它出图；[] = 找过没有，不写 = 还没找 */
  realPhotos?: string[]
  /** AI 从里面挑出来、真正拿去出图的 */
  refs: string[]
  /** 商品单独摆着（没戴、没拿在手里）的那张，贴真实商品时从它抠图；'' = 没有这种图 */
  flatRef?: string
  /** 商品在那张图里的位置（0–1）：先裁掉相框、多余背景再抠 */
  flatBox?: BrandBox
  /** 已知的材质、尺寸等，原文（多半是中文） */
  facts: string
  giftBox: boolean
  category: BrandCategory
  /** 商品的英文描述，给出图用 */
  subject: string
  /** 单件真实大小（毫米）：资料里写了就用，没写由 AI 估 */
  sizeMm?: number
  copy?: BrandCopy
  copyError?: string
  shots: Record<string, BrandShotState>
  outputs: BrandOutput[]
  composeError?: string
  /** 放进草稿的时间 */
  appliedAt?: number
  createdAt: number
  updatedAt: number
}

export type BrandKitInput = Partial<Pick<BrandKit, 'brandName' | 'accent' | 'policy' | 'policyVi'>> & { wordmarkPath?: string | null; logoPath?: string | null; giftBoxPath?: string | null }
/** held = 被拦下的图；ready = 有能用的首图，可以提交 */
export type BrandItemView = BrandItem & { status: BrandItemStatus; held: string[]; ready: boolean }
export function brandItemView(item: BrandItem): BrandItemView {
  const status = brandItemStatus(item)
  const cover = usableOutputs(item).some((output) => output.key.startsWith('cover:'))
  return { ...item, status, held: heldKeys(item), ready: cover && (status === 'done' || status === 'partial') }
}
export type BrandTemplatesState = { kit: BrandKit; templates: BrandTemplate[]; items: BrandItemView[]; /** 后台设的出图模型，估扣点用 */ imageModel?: string }

export type BrandCreateInput = {
  items: Array<{ draftId?: string; productId?: string; live?: { shopKey: string; productId: string }; name?: string; imagePaths?: string[]; facts?: string }>
  templateIds: string[]
  shots: BrandShot[]
  giftBox?: boolean
  /** 生活照只用这几种拍法；空 = 轮着用 */
  looks?: string[]
  /** 图上的字用哪个国家的语言；在售商品和上架草稿按它自己的国家 */
  market?: ShopMarket
  /** 认出好几种颜色也直接出图，不等确认 */
  auto?: boolean
  launchItemId?: string
}

/** 首图每个模板一张，其余镜头只用第一个模板 */
export const brandShotKey = (shot: BrandShot, templateId: string) => (shot === 'cover' ? `cover:${templateId}` : shot)

/** 要画哪几张首图：生活照画两张，一张用、一张备选 */
export const brandCovers = (templateIds: readonly string[]) =>
  Array.from(new Set(templateIds)).flatMap((templateId) => [{ key: brandShotKey('cover', templateId), templateId }, ...(isLifeTemplate(templateId) ? [{ key: `${brandShotKey('cover', templateId)}-2`, templateId }] : [])]).slice(0, BRAND_MAX_COVERS)

/** 给模板编号就能算上生活照的备选首图；只给个数按一个模板一张算 */
export const brandImagesPerProduct = (templates: number | readonly string[], shots: readonly BrandShot[], giftBox = false) => {
  const covers = typeof templates === 'number' ? Math.min(BRAND_MAX_COVERS, templates) : brandCovers(templates).length
  return covers ? covers + new Set(shots.filter((shot) => shot !== 'cover')).size + (giftBox ? 1 : 0) : 0
}

export function brandItemStatus(item: BrandItem): BrandItemStatus {
  const states = Object.values(item.shots)
  if (item.copyError) return 'failed'
  if (item.awaiting) return 'confirm'
  if (states.some((state) => state.status === 'running')) return 'running'
  if (states.some((state) => state.status === 'pending')) return item.copy || states.some((state) => state.status !== 'pending') ? 'running' : 'queued'
  if (!states.some((state) => state.status === 'done')) return 'failed'
  // 全被拦下：没有能排版的图，等人看
  if (!states.some((state) => state.status === 'done' && !isHeldShot(state))) return 'partial'
  if (!item.outputs.length) return item.composeError ? 'failed' : 'running'
  return states.some((state) => state.status === 'failed' || isHeldShot(state)) || item.composeError ? 'partial' : 'done'
}

/* ------------------------------------------------------------------ 提示词 */

const KEEP =
  'Copy the product EXACTLY from the reference image(s): same number and order of parts, same motif shapes, same petal, leaf and stone counts, same metal color, same chain or band type. Do not redesign, simplify, add or remove anything; if a part is not visible in the reference, keep it out of view instead of inventing it. Show only this one product. Ignore any text, logo, watermark, packaging or background in the reference. No text, no letters, no logo, no watermark in the output.'

const COVER: Record<BrandCategory, string> = {
  necklace: 'the two sides of the chain open in a wide V and leave the frame near the upper left and upper right corners, so the top centre stays empty, the pendant is the hero just below the centre and spans about 45% of the image width',
  bracelet: 'the decorated section lies in front in sharp focus just below the centre, the chain or band curves away behind it in a relaxed natural loop going softly out of focus, the whole piece is inside the frame with clear margin on both sides',
  earring: 'the pair sits side by side just below the centre, fronts facing the camera at a slight angle, together spanning about 55% of the image width',
  ring: 'the ring stands upright at a slight three-quarter angle just below the centre, its top ornament facing the camera in sharp focus, spanning about 45% of the image width',
  other: 'the product is the single hero just below the centre, at its most recognizable angle, spanning about 60% of the image width, fully inside the frame',
}
const WEAR: Record<BrandCategory, string> = {
  necklace: 'worn at the collarbone of a young Vietnamese adult woman, only neck, collarbone and shoulders visible, face cropped out, modest ivory satin neckline at the bottom edge; pendant slightly below centre, camera very close on the collarbone; the neck continues naturally to the top edge of the frame and is never cut off, faded or blurred away',
  bracelet: 'worn on the slim wrist of a young Vietnamese adult woman, relaxed hand with short natural nude nails, ivory silk sleeve; the decorated section faces the camera in the centre',
  earring: 'worn in the ear of a young Vietnamese adult woman, close side view showing only the ear, jawline and neck, hair tucked back; exactly one earring visible, the earlobe in the centre, the whole ear inside the frame',
  ring: 'worn on the ring finger of a young Vietnamese adult woman, seen from above the back of a relaxed elegant hand, fingers gently together and pointing to the upper right, short natural nude nails, camera close on the middle segments of the fingers, the ornament faces the camera in the centre',
  other: 'worn or used the way it is meant to be used by a young Vietnamese adult woman, face cropped out, modest ivory clothing, the product in the centre and shot close',
}
const HOLD: Record<BrandCategory, string> = {
  necklace: 'held up gently by an adult woman\'s fingers, the chain draped over them and the pendant hanging free in front of the palm',
  bracelet: 'resting in the open palm of an adult woman\'s hand, the decorated section facing the camera',
  earring: 'the pair resting in the open palm of an adult woman\'s hand, fronts facing the camera',
  ring: 'held between the thumb and index finger of an adult woman, the ornament facing the camera',
  other: 'held naturally in an adult woman\'s hands, shown at its true size',
}

/** 真人首图：每类首饰一种拍法 */
const WORN_COVER: Record<BrandCategory, string> = {
  earring: 'Very tight side view against a plain blue-grey wall: the ear alone is about 45% of the frame height, only ear, jaw corner and upper neck are in the frame, cheek cropped at the edge, eye and mouth outside the frame, long dark silky hair tucked behind the ear, a white or dark collar at the bottom edge. She wears one earring on the lobe, and in the foreground beside it her thumb and index finger hold the matching second earring up to the camera, sharp and only slightly larger because it is closer. Exactly these two pieces are visible.',
  necklace: 'Close-up of collarbones and lower neck, the frame cut just below the lips, black straight-neck top, dark hair falling over one shoulder, dim charcoal background with one soft beam of side light making the pendant glitter. The pendant sits in the centre, framing is tight so every stone is readable; two fingertips lightly lift the chain at one side.',
  bracelet: 'Close-up of one slender wrist filling the frame, dark charcoal knit sleeve pushed back, dark blurred background, no face visible. The bracelet wraps the wrist with its decorated section facing the camera across the middle of the frame, large and sharp; the fingertips of the other hand gently hold its end.',
  ring: 'Close-up of one slender hand wearing the ring on the ring finger, fingers relaxed and slightly curled over the edge of a black knit sleeve, very dark background, one soft beam of sunlight hitting the ring so its stones flash. The band goes straight around the finger; the ring is in the centre and framing is tight.',
  other: 'The product is worn or held in one slender hand exactly the way it is meant to be used, in the centre and shot close, dark charcoal knit sleeve, dark blurred background.',
}

function buildWornCoverPrompt(input: { category: BrandCategory; subject: string; sizeMm?: number; refCount: number }) {
  const { category } = input
  return [
    'Square photo that looks like a real candid close-up taken by a friend with a good phone camera, not a studio advertisement.',
    `Reference image${input.refCount > 1 ? `s 1-${input.refCount} show` : ' 1 shows'} the product.`,
    `Subject: ${input.subject || 'the product in the reference image'}.`,
    `${KEEP} Keep the number of chain strands and layers. Ignore any person, hand and photo frame in the reference.`,
    WORN_COVER[category],
    'The model is an original anonymous young adult Asian woman in her early twenties, eyes never visible, fair luminous clean skin with real texture and a faint natural blush, not plastic; a few soft wispy hair strands. Hands are anatomically correct, slender, with long almond nails in glossy milky pink.',
    'Soft diffused cool-neutral light, slightly shallow depth of field, moody muted tones, strong contrast between the bright jewelry and the dark surroundings. The jewelry is the sharpest and brightest thing in the photo, with small crisp sparkles on the stones.',
    productSizeRule({ kind: category, place: category === 'other' ? 'hand' : 'worn', mm: input.sizeMm, text: input.subject }),
    'The top left corner is calm and dark. No frame, no border, no collage.',
  ].filter(Boolean).join('\n')
}

export function buildBrandImagePrompt(input: { shot: BrandShot; template: BrandTemplate; category: BrandCategory; subject: string; sizeMm?: number; refCount: number; giftBox?: boolean; fix?: string }): string {
  const { shot, template, category } = input
  if (input.fix) return `${buildBrandImagePrompt({ ...input, fix: undefined })}\nA previous attempt was rejected for this mistake, do not repeat it: ${input.fix}`
  if (shot === 'cover' && template.worn) return buildWornCoverPrompt(input)
  const gift = Boolean(input.giftBox && shot === 'cover')
  // 图片顺序：商品参考图 → 场景底图 → 礼盒
  const refs = [`Reference image${input.refCount > 1 ? `s 1-${input.refCount} show` : ' 1 shows'} the product.`]
  let next = input.refCount + 1
  if (template.scenePath) refs.push(`Image ${next++} shows the scene to reuse: keep its surface, backdrop, colors and light, but nothing else from it.`)
  if (gift) refs.push(`Image ${next} shows the brand gift box.`)
  const place =
    shot === 'cover'
      ? `Composition: ${COVER[category]}. Scene: ${template.scene}`
      : shot === 'macro'
        ? `Composition: an extreme macro of the main ornament filling about 75% of the frame, seen at a slight angle, razor-sharp on the ornament and softly blurred behind, fine material texture visible. Scene: ${template.scene}`
        : `The product is ${shot === 'wear' ? WEAR[category] : HOLD[category]}. Setting: ${template.mood}. Natural skin texture, correct hand and body anatomy.`
  return [
    'Photorealistic premium product advertising photograph, square, 100mm macro lens, shallow depth of field, true-to-life metal and materials.',
    refs.join(' '),
    `Subject: ${input.subject || 'the product in the reference image'}.`,
    KEEP,
    place,
    productSizeRule({ kind: category, place: shot === 'wear' ? 'worn' : shot === 'hold' ? 'hand' : 'alone', mm: input.sizeMm, text: input.subject }),
    gift
      ? 'The brand gift box from its reference stands small and slightly out of focus in the bottom right corner behind the product, about 24% of the image width, same box shape, color and printing; it must not touch or cover the product.'
      : shot === 'macro' ? '' : 'The bottom right corner is calm and empty.',
    shot === 'macro' ? '' : 'The top quarter of the image is calm, empty and evenly toned for a brand name.',
  ].filter(Boolean).join('\n')
}

/** 挑一张能抠出整件商品的图 */
export const buildBrandFlatPickPrompt = (count: number) =>
  [
    `These ${count} images (numbered 1-${count}) are photos of the same jewelry product.`,
    'Pick the one best for cutting the product out: the whole product is visible, lying or hanging alone, NOT worn on a body and NOT held by a hand or fingers, nothing covering it, as large and sharp as possible. Ignore text, logo frames and borders around the photo.',
    'Also give "box": the tight bounding box of the whole product (chain, clasp and every dangle included) in that image, as [ymin, xmin, ymax, xmax] in 0-1000, NOT including any photo frame, border, banner or logo.',
    'Reply with JSON only: {"best": <number 1-' + count + ', or 0 if no image qualifies>, "box": [ymin, xmin, ymax, xmax]}',
  ].join('\n')

export function parseBrandFlatPick(raw: string, count: number): { index: number; box?: BrandBox } {
  const json = (parseLooseJson(raw) || {}) as { best?: unknown; box?: unknown }
  const value = Math.round(Number(json.best))
  const index = value >= 1 && value <= count ? value - 1 : -1
  const numbers = Array.isArray(json.box) ? json.box.map((n) => Number(n) / 1000) : []
  const [y0, x0, y1, x1] = numbers
  const valid = numbers.length === 4 && numbers.every((n) => n >= 0 && n <= 1) && x1 - x0 > 0.05 && y1 - y0 > 0.05
  return { index, ...(index >= 0 && valid ? { box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } } : {}) }
}

export function buildBrandScenePrompt(description: string, hasReference: boolean) {
  return [
    'Photorealistic empty set for premium product photography, square, seen slightly from above, ready to place one small product on.',
    `Scene described by the art director (any language): ${description || 'follow the reference image'}`,
    hasReference ? 'Use the reference image only for its surface, backdrop, colors and light. Remove any product, person, text and logo that is in it.' : '',
    'One clear surface with a smooth calm area in the centre, calm evenly toned top quarter, real directional light and shadows, refined and expensive looking, no clutter.',
    'No product, no jewelry, no people, no text, no logo, no watermark.',
  ].filter(Boolean).join('\n')
}

export function buildBrandAnalyzePrompt(input: { market?: ShopMarket; name: string; facts: string; imageCount: number; brandName: string; /** 要分清颜色和件数时带上规格值（可以是空的） */ values?: Array<{ id: string; name: string; photo?: number }> }) {
  const { country, language } = shopMarket(input.market)
  return [
    `You prepare one product for a premium TikTok Shop ${country} listing. ${input.imageCount} photo(s) of ${input.values ? 'ONE listing' : 'the SAME product'} are attached, numbered from 1.`,
    `Product name from the seller: ${input.name || '(none)'}`,
    `Known facts from the seller or supplier (may be Chinese):\n${input.facts || '(none)'}`,
    input.brandName ? `Brand: ${input.brandName}` : '',
    'Reply with one JSON object only:',
    '{"refs":[numbers of the 1-2 photos that show the product itself largest, sharpest and most complete, best first],',
    `"category":"${BRAND_CATEGORIES.join('|')}",`,
    '"subject":"English, under 60 words: exactly what the product looks like - every motif, petal/leaf/stone count, order of parts, metal color, chain or band type. Only what is visible.",',
    '"sizeMm":{"value":number,"stated":true|false},',
    `"name":"short ${language} product name, 2-5 words, no brand",`,
    `"moodTitle":"${language}, 2-5 words, an emotional line","moodText":"${language}, 1-2 short sentences, under 130 characters, about how it looks and when to wear it",`,
    `"craftTitle":"${language}, 3-6 words","craftText":"${language}, one sentence under 90 characters about a visible detail",`,
    `"specs":[{"label":"${language} label","value":"${language} value, under 24 characters"}]}`,
    `Rules for specs: at most ${BRAND_MAX_SPECS}, translate ONLY facts given above that a buyer cares about (material, size, weight, stone, closure, color). Never guess. Skip supplier data such as origin, stock, customs, wholesale or sample info. If no facts are given, return only style and color you can see.`,
    'sizeMm: real size in millimeters of one piece. Earring: one earring from top to bottom as worn; necklace: the pendant only, not the chain; bracelet: its largest motif; ring: the ornament on top; other: the longest side. Use the number in the facts if there is one (stated true; ignore packaging size and chain length). Otherwise estimate (stated false) from parts with known size such as posts, clasps, hands or ears in the photos, and prefer the smaller plausible value because macro photos make jewelry look big: studs are usually 5-10, huggie hoops 10-14, small drops 14-22, only long drops and tassels 30-50, pendants 10-22, ring ornaments 5-12.',
    `${language === 'Vietnamese' ? 'Never write Vàng or Bạc alone for a color; write Ánh vàng or Ánh bạc' : `For a color never write the bare ${language} word for gold or silver; write gold-tone or silver-tone in ${language}`} unless the facts say real gold or silver. Do not promise anything (warranty, waterproof, no fading, hypoallergenic) that is not in the facts.`,
    input.values ? buildLineupAnalyzeRules(input.values, input.market) : '',
  ].filter(Boolean).join('\n')
}

/** refCount：前几张是同一件真实商品的不同角度。只给第 1 张会误报：别的角度才看得到的吊坠、副链会被当成「多出来的」 */
export function buildBrandCheckPrompt(keys: string[], size?: { category: BrandCategory; sizeMm?: number; subject?: string }, refCount = 1) {
  const rule = size ? productSizeRule({ kind: size.category, place: 'any', mm: size.sizeMm, text: size.subject }).split(' The product photos are macro')[0] : ''
  const refs = Math.max(1, Math.round(refCount))
  return [
    refs === 1 ? 'Image 1 is the real product.' : `Images 1-${refs} are photos of the same real product from different angles; together they show every part of it.`,
    'The following images are new photos that must show the SAME product:',
    ...keys.map((key, index) => `Image ${index + refs + 1}: "${key}"`),
    `For each new photo compare motif shapes, petal/leaf/stone counts, order of parts, chains, number of chain strands, dangles, metal color and proportions with ${refs === 1 ? 'image 1' : 'the real product photos'}. A part counts as correct if it appears in ANY of the real product photos. Ignore background, light, camera angle and parts hidden from view. Also flag broken hands, a broken or unclosed chain, a ring whose band does not go straight across and around the finger, extra products, or any visible text.${size?.category === 'earring' ? ' Earrings are sold as a pair: one worn and one held in the fingers is correct.' : ''}`,
    rule ? `Where an ear, neck, wrist or hand is visible, also check the size. ${rule} Set "same" to false with the note "商品画得太大" only if it is drawn more than 1.6 times that size.` : '',
    'Reply with one JSON object only, keyed by the quoted names:',
    '{"<name>":{"same":true|false,"note":"if false: the problem in Simplified Chinese, under 25 characters, else empty","box":[ymin,xmin,ymax,xmax]}}',
    'box is the tight bounding box, 0-1000, of the decorative main part of the product (for a necklace only the pendant, not the plain chain; for other products the whole product).',
  ].filter(Boolean).join('\n')
}

const policyLines = (value: string) => value.split(/\n+/).map((item) => item.trim()).filter(Boolean).slice(0, 6)

/** 每条前面带 [1] [2]：模型有时会把换行吃掉，靠编号拆回来 */
export const buildPolicyPrompt = (policy: string, market?: ShopMarket) =>
  `Translate this shop warranty / exchange policy into natural, polite, concise ${shopMarket(market).language} for customers. Keep every number and condition, add nothing. Keep the [1] [2] markers, one rule per line, plain text without bullets.\n\n${policyLines(policy).map((item, index) => `[${index + 1}] ${item}`).join('\n')}`

export const parsePolicy = (reply: string) => policyLines(reply.replace(/\s*\[\d+\]\s*/g, '\n')).join('\n')

/* ------------------------------------------------------------------ 解析 */

const line = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

export function normalizeBrandCopy(input: Partial<BrandCopy> | undefined): BrandCopy {
  return {
    name: line(input?.name, 40),
    moodTitle: line(input?.moodTitle, 40),
    moodText: line(input?.moodText, 180),
    craftTitle: line(input?.craftTitle, 50),
    craftText: line(input?.craftText, 130),
    specs: (Array.isArray(input?.specs) ? input.specs : [])
      .map((spec) => ({ label: line(spec?.label, 28), value: line(spec?.value, 60) }))
      .filter((spec) => spec.label && spec.value)
      .slice(0, BRAND_MAX_SPECS),
  }
}

export function parseBrandAnalysis(raw: string, imageCount: number) {
  const json = parseLooseJson(raw) as Record<string, any> | null
  if (!json || typeof json !== 'object') throw new Error('AI 没看懂这个商品，请重试')
  const copy = normalizeBrandCopy(json as Partial<BrandCopy>)
  if (!copy.name) throw new Error('AI 没写出款名，请重试')
  const refs = Array.from(new Set((Array.isArray(json.refs) ? json.refs : []).map((n: unknown) => Math.round(Number(n)) - 1))).filter((n) => n >= 0 && n < imageCount).slice(0, 2)
  return {
    refs: refs.length ? refs : [0],
    category: (BRAND_CATEGORIES as readonly string[]).includes(json.category) ? (json.category as BrandCategory) : ('other' as const),
    subject: line(json.subject, 600),
    sizeMm: cautiousSizeMm((BRAND_CATEGORIES as readonly string[]).includes(json.category) ? json.category : 'other', json.sizeMm?.value ?? json.sizeMm, json.sizeMm?.stated === true, line(json.subject, 600)),
    copy,
  }
}

export function parseBrandCheck(raw: string, keys: string[]) {
  const json = (parseLooseJson(raw) || {}) as Record<string, any>
  const out: Record<string, { check: 'ok' | 'warn'; note: string; box?: BrandBox }> = {}
  for (const key of keys) {
    const entry = json[key]
    if (!entry || typeof entry.same !== 'boolean') continue
    const box = Array.isArray(entry.box) ? entry.box.map((n: unknown) => Number(n) / 1000) : []
    const [y0, x0, y1, x1] = box
    const valid = box.length === 4 && box.every((n: number) => n >= 0 && n <= 1) && x1 - x0 > 0.05 && y1 - y0 > 0.05
    out[key] = { check: entry.same ? 'ok' : 'warn', note: entry.same ? '' : line(entry.note, 60), ...(valid ? { box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } } : {}) }
  }
  return out
}

/* ------------------------------------------------------------------ 取景 */

/**
 * 手机列表里图很小，商品要占得够大：按商品位置裁一刀，让主体占到画面宽的 62%（最多放大 1.4 倍），
 * 同时给顶部品牌字留出 26% 的高度、四边留 5%。返回底图里的正方形（0–1）。
 */
export function brandCrop(box: BrandBox | undefined, options: { target?: number; maxZoom?: number; top?: number } = {}) {
  if (!box) return { x: 0, y: 0, size: 1 }
  const { target = 0.62, maxZoom = 1.4, top = 0.26 } = options
  const margin = 0.05
  const size = Math.min(1, Math.max(1 / maxZoom, box.w / target, box.w / (1 - margin * 2), box.h / (1 - top - margin)))
  const clamp = (value: number) => Math.max(0, Math.min(1 - size, value))
  const centreY = top + (1 - top - margin) / 2
  return { x: clamp(box.x + box.w / 2 - size / 2), y: clamp(box.y + box.h / 2 - centreY * size), size }
}
