/** 8 种语言的文案：键一样、占位符一样；AI 店长还要求键顺序一样、没有漏翻成英文或中文的。越南语是用户市场，所有文案（含主文件）都不许缺、不许留英文。 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(__dirname, '../src/renderer/src/locales')
const LANGS = ['en-US', 'vi-VN', 'id-ID', 'ja-JP', 'th-TH', 'ko-KR', 'ms-MY']
/** 历史上就没翻全、靠英文兜底的（越南语除外）：只核对已有条目的占位符，补全后从这里删掉 */
const PARTIAL = new Set(['ai', 'cloud', 'seller-inventory'])
/** 和英语写法本来就一样的 */
const SAME_AS_ENGLISH = new Set(['Listing', 'Total', 'video …{tail}', 'Video', 'video', 'GMV', 'ROI', 'Mix', 'Shop'])

type Texts = Map<string, string>
const flat = (value: object, prefix = ''): Array<[string, string]> =>
  Object.entries(value).flatMap(([key, item]) => (item && typeof item === 'object' ? flat(item, `${prefix}${key}.`) : [[prefix + key, String(item)] as [string, string]]))
const read = (dir: string, lang: string): Texts => new Map(flat(JSON.parse(readFileSync(join(root, dir, `${lang}.json`), 'utf8').replace(/^\uFEFF/, ''))))
const holes = (text: string) => [...new Set(text.match(/\{\s*\w+\s*\}/g) ?? [])].map((hole) => hole.replace(/\s/g, '')).sort().join()
const holeless = (text: string) => text.replace(/\{\s*\w+\s*\}/g, '')

const dirs = readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((dir) => { const files = readdirSync(join(root, dir)); return ['zh-CN', ...LANGS].every((lang) => files.includes(`${lang}.json`)) })
assert.ok(dirs.includes('ai-manager'))

const problems: string[] = []
for (const dir of dirs) {
  const zh = read(dir, 'zh-CN')
  for (const lang of LANGS) {
    const other = read(dir, lang)
    if (!PARTIAL.has(dir) || lang === 'vi-VN') for (const key of zh.keys()) if (!other.has(key)) problems.push(`${dir}/${lang} 缺 ${key}`)
    for (const key of other.keys()) if (!zh.has(key)) problems.push(`${dir}/${lang} 多出 ${key}`)
    for (const [key, text] of other) if (zh.has(key) && holes(text) !== holes(zh.get(key)!)) problems.push(`${dir}/${lang} 占位符不一样 ${key}：${text}`)
  }
}

// 越南语：主文件和只有三种语言的 listing 也算上
/** 越南语里就这么写的：外来词、品牌、国家名 */
const VI_SAME = new Set(['Alipay', 'Creative Studio', 'Email', 'Feishu', 'Hook', 'Indonesia', 'JPG, PNG, WEBP', 'LIVE', 'Malaysia', 'Muse Creative', 'Philippines', 'Qiniu', 'Seller Center', 'Shop', 'TK Creative', 'TikTok Creative Studio', 'Video', 'Video {id}', 'WeChat Pay', 'WeCom', 'tk Creative', '±1s (Shift ±5s)'])
for (const dir of ['.', 'listing', ...dirs]) {
  const [zh, en, vi] = [read(dir, 'zh-CN'), read(dir, 'en-US'), read(dir, 'vi-VN')]
  const name = dir === '.' ? '主文件' : dir
  for (const [key, text] of zh) {
    if (!text) continue
    const own = vi.get(key)
    if (own === undefined) { problems.push(`${name}/vi-VN 缺 ${key}`); continue }
    if (holes(own) !== holes(text)) problems.push(`${name}/vi-VN 占位符不一样 ${key}：${own}`)
    if (own === en.get(key) && own !== text && /[a-z]{2}/i.test(holeless(own)) && !VI_SAME.has(own)) problems.push(`${name}/vi-VN 还是英文 ${key}：${own}`)
    if (/\p{Script=Han}/u.test(own)) problems.push(`${name}/vi-VN 混进中文 ${key}：${own}`)
  }
}

// 越南语不许漏声调（「Sua chi phi」这种）：3 个词以上、整句一个带声调的字母都没有就算；.ts 的 auto-ui 不查
const VI_PLAIN = new Set(['Tenant Access Token', 'TikTok Creative Studio', 'Video sang Live Photo', 'Giao cho AI', 'JPG, PNG, WEBP', 'Qua Seller Center', 'GMV video / LIVE', 'Xem trong Seller Center'])
for (const dir of ['.', 'listing', ...dirs]) {
  for (const [key, text] of read(dir, 'vi-VN')) {
    if (VI_PLAIN.has(text) || /^https?:/.test(text)) continue
    const words = holeless(text).match(/\p{L}{2,}/gu) ?? []
    if (words.length >= 3 && !/[^\x00-\x7f]/.test(words.join(''))) problems.push(`${dir === '.' ? '主文件' : dir}/vi-VN 没写声调 ${key}：${text}`)
  }
}

const zh = read('ai-manager', 'zh-CN')
const en = read('ai-manager', 'en-US')
for (const lang of LANGS) {
  const other = read('ai-manager', lang)
  if ([...other.keys()].join() !== [...zh.keys()].join()) problems.push(`ai-manager/${lang} 键顺序和中文不一样`)
  for (const [key, text] of other) {
    if (lang !== 'en-US' && text === en.get(key) && text !== zh.get(key) && /[a-z]{2}/i.test(holeless(text)) && !SAME_AS_ENGLISH.has(text)) problems.push(`ai-manager/${lang} 还是英文 ${key}：${text}`)
    if (lang !== 'ja-JP' && /\p{Script=Han}/u.test(text)) problems.push(`ai-manager/${lang} 混进中文 ${key}：${text}`)
  }
}
assert.equal(problems.length, 0, `\n${problems.join('\n')}`)
console.log(`locale parity smoke ok（${dirs.length} 组文案，越南语另加主文件和 listing）`)
