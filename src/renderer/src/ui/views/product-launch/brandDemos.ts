/** 内置品牌模板的预览图（虚构的示例首饰，没有品牌字） */
const demos = import.meta.glob<string>('../../../assets/brand-templates/*.webp', { eager: true, import: 'default', query: '?url' })

export const brandDemo = (id: string) => demos[`../../../assets/brand-templates/${id}.webp`] || ''

/** 首图拍法的示例图；没有示例的只显示名字 */
const looks = import.meta.glob<string>('../../../assets/brand-looks/*.webp', { eager: true, import: 'default', query: '?url' })
export const brandLookDemo = (category: string, look: string) => looks[`../../../assets/brand-looks/${category}-${look}.webp`] || ''
