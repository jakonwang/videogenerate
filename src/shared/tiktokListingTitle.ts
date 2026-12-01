/** 上架助手：整理 AI 生成的标题（去掉中间的 SKU、结尾统一带 SKU、最长 200 字）。电脑端和网页版共用。 */

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function normalizeGeneratedTitle(title: string, sku: string) {
  const cleanTitle = String(title || '').replace(/\s+/g, ' ').trim()
  const cleanSku = String(sku || '').replace(/\s+/g, ' ').trim()
  if (!cleanTitle || !cleanSku) return cleanTitle.slice(0, 200)

  const skuPattern = new RegExp(`(?:^|[\\s,.:;\\-\\[\\]()])${escapeRegExp(cleanSku)}(?=$|[\\s,.:;\\-\\[\\]()])`, 'gi')
  const stripped = cleanTitle
    .replace(skuPattern, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[-,:;]+$/g, '')

  const base = stripped || cleanTitle
  const normalized = base.toLowerCase().endsWith(cleanSku.toLowerCase()) ? base : `${base} ${cleanSku}`.trim()
  return normalized.slice(0, 200)
}
