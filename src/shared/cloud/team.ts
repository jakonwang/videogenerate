/**
 * 子账号与角色权限：三端（云端、电脑端、网页 / 手机）共用的类型和判断。规划见 docs/team-roles-plan.md。
 *
 * 身份：店主 = 原来的账号，数据、点数、会员都在店主名下；成员有自己的登录账号，按角色使用店主的数据。
 * 规则表（哪个接口 / 功能调用要什么权限）在 ./teamRules.ts；没登记的一律不给。
 */

export const TEAM_FEATURES = ['research', 'create', 'publish', 'products', 'ads', 'creators', 'business'] as const
export type TeamFeature = (typeof TEAM_FEATURES)[number]
export type TeamLevel = 'none' | 'view' | 'edit'

export const TEAM_FEATURE_LABELS: Record<TeamFeature, string> = {
  research: '选品、款式',
  create: '素材、修图、出视频、混剪',
  publish: '视频发布页',
  products: '商品管理',
  ads: 'GMV MAX',
  creators: '达人',
  business: '经营数据、店铺、库存',
}

export const TEAM_SWITCHES = ['publishOut', 'contactCreators', 'editAds', 'editShopProducts', 'seeProfit', 'spendPoints', 'approve', 'exportDelete'] as const
export type TeamSwitch = (typeof TEAM_SWITCHES)[number]
export const TEAM_SWITCH_LABELS: Record<TeamSwitch, { name: string; desc: string }> = {
  publishOut: { name: '对外发布', desc: '发视频、发图文、定时发布' },
  contactCreators: { name: '联系达人', desc: '发邀约、发私信、批样品' },
  editAds: { name: '改广告', desc: '预算、出价、暂停、开新计划' },
  editShopProducts: { name: '改店铺商品', desc: '改价、改库存、上下架、改标题和图、删除' },
  seeProfit: { name: '看成本和利润', desc: '成本、毛利、结算、保本线' },
  spendPoints: { name: '花点数', desc: 'AI 出图、出视频' },
  approve: { name: '批准', desc: 'AI 店长的建议、审核收件箱' },
  exportDelete: { name: '导出和删除', desc: '导出表格、删除素材和成片' },
}

export type TeamPermissions = {
  features: Record<TeamFeature, TeamLevel>
  switches: TeamSwitch[]
  /** 只有「副管理员」这个内置角色为 true，自建角色不能打开 */
  manageMembers: boolean
}

export type TeamRole = TeamPermissions & {
  /** 内置角色用固定 id（见 TEAM_PRESET_ROLES），自建的由云端生成 */
  id: string
  name: string
  builtin: boolean
  /** 内置角色被店主改过，可以「恢复默认」 */
  changed: boolean
  members: number
}

/** 店铺编号和电脑端 shopKey 一致；名字只用来显示 */
export type TeamShop = { key: string; name: string }

export type TeamMemberStatus = 'active' | 'pending' | 'disabled' // pending = 待首次登录
export type TeamMember = {
  id: string
  name: string
  account: string
  roleId: string
  roleName: string
  /** null = 全部店铺 */
  shops: TeamShop[] | null
  /** null = 不限 */
  dailyPoints: number | null
  pointsToday: number
  status: TeamMemberStatus
  lastLoginAt: number | null
  createdAt: number
}

/** 登录的成员现在能做什么（云端每次请求重新算；店主没有这个对象） */
export type TeamAccess = TeamPermissions & {
  memberId: string
  name: string
  ownerId: string
  roleId: string
  roleName: string
  shops: TeamShop[] | null
  dailyPoints: number | null
}

/** GET /me 里带的团队信息；店主为 { access: null } */
export type TeamMe = { access: TeamAccess | null; /** 数据归谁（店主 id；店主自己就是自己的 id） */ dataUserId: string }

const level = (research: TeamLevel, create: TeamLevel, publish: TeamLevel, products: TeamLevel, ads: TeamLevel, creators: TeamLevel, business: TeamLevel) => ({ research, create, publish, products, ads, creators, business })

export const TEAM_PRESET_ROLES: Array<TeamPermissions & { id: string; name: string }> = [
  { id: 'deputy', name: '副管理员', manageMembers: true, features: level('edit', 'edit', 'edit', 'edit', 'edit', 'edit', 'edit'), switches: [...TEAM_SWITCHES] },
  { id: 'operator', name: '运营', manageMembers: false, features: level('edit', 'edit', 'edit', 'edit', 'view', 'view', 'view'), switches: ['publishOut', 'editShopProducts', 'spendPoints'] },
  { id: 'editor', name: '剪辑', manageMembers: false, features: level('view', 'edit', 'view', 'none', 'none', 'none', 'none'), switches: ['spendPoints'] },
  { id: 'advertiser', name: '投手', manageMembers: false, features: level('view', 'view', 'view', 'view', 'edit', 'none', 'view'), switches: ['editAds', 'seeProfit'] },
  { id: 'creatorCare', name: '达人客服', manageMembers: false, features: level('view', 'none', 'none', 'view', 'none', 'edit', 'none'), switches: ['contactCreators'] },
  { id: 'finance', name: '财务', manageMembers: false, features: level('none', 'none', 'none', 'view', 'view', 'none', 'view'), switches: ['seeProfit', 'exportDelete'] },
]

export const TEAM_DEFAULT_SEATS = 5
export const TEAM_SEATS_CONFIG_KEY = 'team.defaultSeats'

/**
 * 一个操作要什么权限。
 * - owner：只有店主能做（授权、密钥、会员、API Key、自动运行总开关、换电脑）
 * - self：任何登录的人都能做（看自己的信息、改自己的密码、读进度这类不含店铺数据的）
 * - feature + level：features 里任意一个达到 level 就行
 * - switches：还要同时打开这些开关
 * - shopData / profitData：结果或参数里有店铺数据 / 成本利润。限定了店铺（或没有 seeProfit）的成员，
 *   只有电脑端已接好过滤的方法才能用（./teamScope.ts 里的清单），没接好的拒绝
 * - requestable：没有权限时可以「提交给店主批」
 * - log：操作记录里显示的一句话；不填 = 只读，不记
 */
export type TeamRule = {
  owner?: true
  self?: true
  features?: TeamFeature[]
  level?: 'view' | 'edit'
  switches?: TeamSwitch[]
  shopData?: true
  profitData?: true
  requestable?: true
  /** 之后自动任务花的点数算店主的，记不到人：设了每天上限的成员不能用，不然能绕过上限 */
  ownerPoints?: true
  log?: string
}

export type TeamCheck = { ok: true } | { ok: false; reason: string; /** 缺哪个开关，页面提示用 */ missing?: TeamSwitch; feature?: TeamFeature }

const reached = (have: TeamLevel, need: 'view' | 'edit') => have === 'edit' || (need === 'view' && have === 'view')

/** access 为 null = 店主，全都可以。rule 为 null = 没登记，成员一律不行 */
export function checkTeamRule(access: TeamAccess | null, rule: TeamRule | null): TeamCheck {
  if (!access) return { ok: true }
  if (!rule) return { ok: false, reason: '这个操作没有对成员开放，请找店主' }
  if (rule.owner) return { ok: false, reason: '这个操作只有店主能做' }
  if (rule.self) return { ok: true }
  if (!rule.features?.length && !rule.switches?.length) return { ok: false, reason: '这个操作没有对成员开放，请找店主' }
  const need = rule.level ?? 'view'
  if (rule.features?.length && !rule.features.some((feature) => reached(access.features[feature] ?? 'none', need))) {
    const feature = rule.features[0]
    return { ok: false, reason: `需要店主开通「${TEAM_FEATURE_LABELS[feature]}」${need === 'edit' ? '的操作权限' : ''}`, feature }
  }
  const missing = rule.switches?.find((item) => !access.switches.includes(item))
  if (missing) return { ok: false, reason: `需要店主开通「${TEAM_SWITCH_LABELS[missing].name}」`, missing }
  if (rule.ownerPoints && access.dailyPoints != null) return { ok: false, reason: '你有每天点数上限，这个操作的花费记不到个人，请找店主' }
  return { ok: true }
}

export const canFeature = (access: TeamAccess | null, feature: TeamFeature, need: 'view' | 'edit' = 'view') => !access || reached(access.features[feature] ?? 'none', need)
export const canSwitch = (access: TeamAccess | null, name: TeamSwitch) => !access || access.switches.includes(name)
/** a 的权限是不是都在 b 里（副管理员只能给出自己有的） */
export function permissionsWithin(a: TeamPermissions, b: TeamPermissions) {
  const rank = { none: 0, view: 1, edit: 2 }
  return (!a.manageMembers || b.manageMembers) && TEAM_FEATURES.every((f) => rank[a.features[f] ?? 'none'] <= rank[b.features[f] ?? 'none']) && a.switches.every((s) => b.switches.includes(s))
}

/** 把任意输入整理成合法权限：不认识的键丢掉，缺的按 none */
export function normalizePermissions(input: unknown): Omit<TeamPermissions, 'manageMembers'> {
  const raw = (input && typeof input === 'object' ? input : {}) as { features?: Record<string, unknown>; switches?: unknown }
  const features = Object.fromEntries(TEAM_FEATURES.map((f) => [f, raw.features?.[f] === 'edit' ? 'edit' : raw.features?.[f] === 'view' ? 'view' : 'none'])) as Record<TeamFeature, TeamLevel>
  const list = Array.isArray(raw.switches) ? raw.switches : []
  return { features, switches: TEAM_SWITCHES.filter((s) => list.includes(s)) }
}

/* ------------------------------------------------------------------ 接口形状 */

export type TeamOverview = { members: TeamMember[]; roles: TeamRole[]; seats: { used: number; total: number }; /** 正在看的人能不能改角色（只有店主） */ canEditRoles: boolean }
export type TeamMemberInput = { name: string; account: string; password: string; roleId: string; shops: TeamShop[] | null; dailyPoints: number | null }
export type TeamMemberPatch = Partial<Pick<TeamMemberInput, 'name' | 'roleId' | 'shops' | 'dailyPoints' | 'password'>> & { status?: 'active' | 'disabled' }

export type TeamLogResult = 'ok' | 'denied' | 'failed'
export type TeamLogEntry = {
  id: number
  at: number
  memberId: string
  memberName: string
  roleName: string
  action: string
  /** 功能分类（筛选用） */
  kind: TeamFeature | 'team' | 'other'
  shop: string
  result: TeamLogResult
  reason: string
  /** 改前、改后、设备等，已是给人看的中文标签 */
  details: Array<{ label: string; value: string }>
}
export type TeamLogQuery = { result?: TeamLogResult; memberId?: string; kind?: string; shop?: string; days?: number; page?: number }
export type TeamLogPage = { items: TeamLogEntry[]; total: number; page: number; pageSize: number; counts: Record<'all' | TeamLogResult, number> }

/** 提交给店主批：批准后由云端以店主身份执行一次 */
export type TeamRequestStatus = 'waiting' | 'approved' | 'rejected' | 'failed' | 'expired'
export type TeamRequest = {
  id: string
  memberId: string
  memberName: string
  ns: string
  method: string
  summary: string
  details: Array<{ label: string; value: string }>
  shop: string
  status: TeamRequestStatus
  reason: string
  createdAt: number
  decidedAt: number | null
}
/** 7 天没处理就过期 */
export const TEAM_REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** 电脑代办里带的「是谁」；店主自己从网页操作时没有 */
export type TeamRelayActor = Pick<TeamAccess, 'memberId' | 'name' | 'shops' | 'switches' | 'features'>
