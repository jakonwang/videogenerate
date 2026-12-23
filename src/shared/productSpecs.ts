/** 店铺商品里的一个规格 */
export type ProductSpec = { skuId: string; name: string; sellerSku: string }

const nameKey = (value: unknown) => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

/** 以前手动加的规格没有编号：名字两边都只对上一个的，补上编号；对不上的原样留着 */
export function linkSpecs<T extends { name: string; skuId?: string; sellerSku?: string }>(variants: T[], specs: ProductSpec[]): T[] {
  const taken = new Set(variants.map((item) => String(item.skuId || '')).filter(Boolean))
  return variants.map((item) => {
    const key = nameKey(item.name)
    if (item.skuId || !key || variants.filter((other) => nameKey(other.name) === key).length !== 1) return item
    const hits = specs.filter((spec) => nameKey(spec.name) === key)
    return hits.length === 1 && !taken.has(hits[0]!.skuId) ? { ...item, skuId: hits[0]!.skuId, sellerSku: item.sellerSku || hits[0]!.sellerSku } : item
  })
}
