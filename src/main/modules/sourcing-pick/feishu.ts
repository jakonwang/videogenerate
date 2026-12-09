import { parseFeishuTableUrl, type SourcingSourceColumn } from '../../../shared/sourcingPick'

/**
 * 飞书开放平台：用自建应用读写多维表格。
 * 要求：应用开通「查看、评论、编辑和管理多维表格」「下载云文档中的图片和附件」权限，
 * 并在这张表格的「…→ 更多 → 添加文档应用」里把应用加进来。
 */

/** 测试时可换成本地模拟服务 */
const API = (process.env.KLIPMILL_FEISHU_API || 'https://open.feishu.cn/open-apis').replace(/\/+$/, '')

export type FeishuCredentials = { appId: string; appSecret: string }

export type FeishuField = { field_id: string; field_name: string; type: number; property?: { options?: Array<{ name: string }> } }

export type FeishuRecord = { record_id: string; fields: Record<string, unknown> }

export type FeishuTable = { appToken: string; tableId: string; viewId?: string; name: string }

const tokenCache = new Map<string, { token: string; expiresAt: number }>()

function explain(code: number, msg: string) {
  if (code === 10003 || code === 10014) return '飞书应用 App ID 或 App Secret 不对'
  if (code === 91402 || code === 1254302 || code === 1254304 || /permission|forbidden|no access/i.test(msg)) {
    return '飞书应用没有这张表的权限：请在表格右上角「…」→「更多」→「添加文档应用」里加上你的应用，并在开放平台开通多维表格权限'
  }
  if (code === 1254005 || code === 1254003 || /not ?found/i.test(msg)) return '找不到这张表，请检查链接'
  return `飞书接口出错（${code}）：${msg}`
}

async function feishuToken(credentials: FeishuCredentials) {
  const cached = tokenCache.get(credentials.appId)
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token
  const res = await fetch(`${API}/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ app_id: credentials.appId, app_secret: credentials.appSecret }),
  })
  const json = (await res.json().catch(() => ({}))) as { code?: number; msg?: string; tenant_access_token?: string; expire?: number }
  if (json.code !== 0 || !json.tenant_access_token) throw new Error(explain(Number(json.code ?? res.status), String(json.msg || res.statusText)))
  tokenCache.set(credentials.appId, { token: json.tenant_access_token, expiresAt: Date.now() + (json.expire || 7200) * 1000 })
  return json.tenant_access_token
}

async function call<T>(credentials: FeishuCredentials, method: 'GET' | 'POST', path: string, body?: unknown, attempt = 0): Promise<T> {
  const token = await feishuToken(credentials)
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = (await res.json().catch(() => ({}))) as { code?: number; msg?: string; data?: T }
  // 频率限制：等一下再试
  if ((res.status === 429 || json.code === 99991400) && attempt < 4) {
    await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)))
    return call(credentials, method, path, body, attempt + 1)
  }
  if (json.code !== 0) throw new Error(explain(Number(json.code ?? res.status), String(json.msg || res.statusText)))
  return json.data as T
}

export async function resolveFeishuTable(credentials: FeishuCredentials, url: string): Promise<FeishuTable> {
  const ref = parseFeishuTableUrl(url)
  if (!ref) throw new Error('请粘贴飞书多维表格的链接（地址里带 /base/ 或 /wiki/）')
  let appToken = ref.token
  if (ref.kind === 'wiki') {
    const data = await call<{ node: { obj_token: string; obj_type: string } }>(credentials, 'GET', `/wiki/v2/spaces/get_node?token=${encodeURIComponent(ref.token)}`)
    if (data.node.obj_type !== 'bitable') throw new Error('这个知识库链接不是多维表格')
    appToken = data.node.obj_token
  }
  const tables = await call<{ items: Array<{ table_id: string; name: string }> }>(credentials, 'GET', `/bitable/v1/apps/${appToken}/tables?page_size=100`)
  const table = tables.items.find((item) => item.table_id === ref.tableId) || (ref.tableId ? undefined : tables.items[0])
  if (!table) throw new Error('链接里的数据表不存在，请在飞书里打开要挑的那张表再复制链接')
  let name = table.name
  if (ref.viewId) {
    const views = await call<{ items: Array<{ view_id: string; view_name: string }> }>(credentials, 'GET', `/bitable/v1/apps/${appToken}/tables/${table.table_id}/views?page_size=100`).catch(() => null)
    const view = views?.items.find((item) => item.view_id === ref.viewId)
    if (view) name = `${table.name} › ${view.view_name}`
  }
  return { appToken, tableId: table.table_id, viewId: ref.viewId, name }
}

export async function listFeishuFields(credentials: FeishuCredentials, table: FeishuTable): Promise<FeishuField[]> {
  const out: FeishuField[] = []
  let pageToken = ''
  do {
    const data = await call<{ items: FeishuField[]; has_more: boolean; page_token?: string }>(
      credentials, 'GET', `/bitable/v1/apps/${table.appToken}/tables/${table.tableId}/fields?page_size=100${pageToken ? `&page_token=${pageToken}` : ''}`,
    )
    out.push(...(data.items || []))
    pageToken = data.has_more ? data.page_token || '' : ''
  } while (pageToken)
  return out
}

export async function listFeishuRecords(credentials: FeishuCredentials, table: FeishuTable, onPage?: (count: number) => void): Promise<FeishuRecord[]> {
  const out: FeishuRecord[] = []
  let pageToken = ''
  do {
    const query = new URLSearchParams({ page_size: '500' })
    if (table.viewId) query.set('view_id', table.viewId)
    if (pageToken) query.set('page_token', pageToken)
    const data = await call<{ items?: FeishuRecord[]; has_more: boolean; page_token?: string }>(credentials, 'GET', `/bitable/v1/apps/${table.appToken}/tables/${table.tableId}/records?${query}`)
    out.push(...(data.items || []))
    onPage?.(out.length)
    pageToken = data.has_more ? data.page_token || '' : ''
  } while (pageToken)
  return out
}

export async function updateFeishuRecords(credentials: FeishuCredentials, table: FeishuTable, records: Array<{ record_id: string; fields: Record<string, unknown> }>) {
  for (let i = 0; i < records.length; i += 500) {
    await call(credentials, 'POST', `/bitable/v1/apps/${table.appToken}/tables/${table.tableId}/records/batch_update`, { records: records.slice(i, i + 500) })
  }
}

export async function downloadFeishuFile(credentials: FeishuCredentials, url: string): Promise<Buffer> {
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${await feishuToken(credentials)}` } })
    if (res.ok) return Buffer.from(await res.arrayBuffer())
    if (res.status === 429 && attempt < 4) {
      await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)))
      continue
    }
    throw new Error(`下载图片失败 HTTP ${res.status}`)
  }
}

/** 飞书字段类型 → 列类型 */
export function feishuColumnType(field: FeishuField): SourcingSourceColumn['type'] {
  if (field.type === 17) return 'image'
  if (field.type === 15) return 'link'
  if (field.type === 2) return 'number'
  if (field.type === 3 || field.type === 4) return 'select'
  if (field.type === 1) return 'text'
  return 'other'
}

/** 各种字段值 → 文字 */
export function feishuText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map((item) => feishuText(item)).filter(Boolean).join('')
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    if ('link' in obj) return String(obj.link || '')
    if ('text' in obj) return String(obj.text || '')
    if ('value' in obj) return feishuText(obj.value)
    if ('name' in obj) return String(obj.name || '')
  }
  return ''
}

export function feishuLink(value: unknown): string {
  if (value && typeof value === 'object' && !Array.isArray(value) && 'link' in (value as object)) return String((value as { link: string }).link || '')
  const text = feishuText(value)
  return /https?:\/\/\S+/.exec(text)?.[0] || ''
}

/** 附件字段的第一张图片下载地址 */
export function feishuImageUrl(value: unknown): string {
  if (!Array.isArray(value)) return ''
  const image = value.find((item) => item && typeof item === 'object' && /^image\//.test(String((item as { type?: string }).type || 'image/'))) as { url?: string; tmp_url?: string } | undefined
  return image?.url || ''
}
