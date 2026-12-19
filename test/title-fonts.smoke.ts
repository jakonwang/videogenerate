/** 标题字幕的两款 TikTok 字体：用自带的字形、缺的字换思源黑体、只带这两款时（服务器）默认字体不受影响 */
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vg-title-fonts-'))
  process.env.VIDEOGENERATE_DATA_DIR = path.join(root, 'data')
  const { resolveMultilangFont, resolveSubtitleRenderFont } = await import('../src/main/lib/fontResolve')
  const { generateBatchSubtitleOverlayAssets } = await import('../src/main/modules/web-platform/batchSubtitleBitmap')
  const out = process.argv[2] || root
  const draw = async (name: string, fontName: string, title: string) => {
    const result = await generateBatchSubtitleOverlayAssets({
      sourceItem: { id: name, sourceVideoPath: `${name}.mp4` } as any,
      titleConfig: { strategy: 'single_for_all', singleText: title, titlePool: [] } as any,
      styleConfig: { fontName, fontSize: 58, fontWeight: 400, fontColor: '#FFFFFF', strokeColor: '#000000', strokeWidth: 10, shadowColor: '#000000', shadowBlur: 0, position: 'center', offsetYRatio: 0.42, safeMargin: 12, textAlign: 'center', maxLines: 2, maxWidthRatio: 0.8, lineGap: 6, lineMode: 'multi', secondaryScale: 1 } as any,
      workDir: path.join(out, name),
    })
    return readFile(result.svgPath, 'utf8')
  }
  try {
    assert.match(String(resolveSubtitleRenderFont('TikTok Sans').path), /TikTokSans-SemiBold\.ttf$/)
    assert.match(String(resolveSubtitleRenderFont('Source Serif 4').path), /SourceSerif4-SemiBold\.ttf$/)
    for (const [name, font, title] of [['sans', 'TikTok Sans', 'Xinh cỡ này mà\nchưa đến 4 chụt ✨'], ['serif', 'Source Serif 4', 'item giúp ae đẹp traii'], ['mixed', 'TikTok Sans', '显脸小 Basic mà sang 🔥']] as const) {
      const svg = await draw(name, font, title)
      assert.equal(/<text/.test(svg), false, `${name}: 全部用字形画，不靠系统字体`)
      assert.ok((svg.match(/<path/g) || []).length > 30, name)
    }
    // 中文不是方块：和同一个字体画的缺字框形状不同
    const glyphs = [...(await draw('han', 'TikTok Sans', '显脸')).matchAll(/<path d="([^"]+)"/g)].map((item) => item[1])
    assert.ok(new Set(glyphs).size >= 2, '两个中文字形状不同')

    // 服务器：字体目录里只有这两款
    const server = path.join(root, 'server-fonts')
    await mkdir(server)
    for (const file of ['TikTokSans-SemiBold.ttf', 'SourceSerif4-SemiBold.ttf']) await copyFile(path.join('resources', 'fonts', file), path.join(server, file))
    process.env.VIDEOGENERATE_FONTS_DIR = server
    assert.match(String(resolveSubtitleRenderFont('TikTok Sans').path), /server-fonts/)
    assert.doesNotMatch(String(resolveMultilangFont().path), /TikTokSans|SourceSerif/, '默认字体不能变成只有拉丁字母的标题字体')
    const ttc = await draw('ttc', 'Microsoft YaHei', '显脸小')
    if (process.platform === 'win32') assert.equal(/<text/.test(ttc), false, '.ttc 合集也能取出字形')
    console.log('title-fonts smoke passed')
  } finally {
    if (!process.argv[2]) await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
