/**
 * 商品分析板以前存在临时目录，被清理后智能出片还把它当参考图发给出图平台，报 ENOENT。
 * 现在：文件不在就退回标准源/商品原图；新生成的分析板存到不会被清理的目录。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { storyboardPrimaryProductRefs, resolveStoryboardProductRefs } from '../src/main/modules/clone/storyboardReferences'
import { analysisProductRefs, productAnalysisBoardDir, resolveBoundCanonicalSourcePath, usableProductGeneratedRefs } from '../src/main/modules/clone/productSnapshot'
import { getAppPaths } from '../src/main/lib/paths'

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vg-clone-board-'))
  try {
    const original = path.join(dir, 'original.png')
    const missingBoard = path.join(dir, 'tmp', 'product-library-analysis-board', 'p1', 'p1_analysis_board_1.png')
    await writeFile(original, 'original')
    const project = {
      id: 'c1',
      boundProductSnapshot: { id: 'p1', analysisBoardPath: missingBoard, canonicalSourcePath: missingBoard, originalImagePaths: [original] },
      sanitizedProductReferenceImagePaths: [missingBoard],
      productReferenceImagePaths: [missingBoard],
      originalProductReferenceImagePaths: [original],
    } as never
    assert.deepEqual(storyboardPrimaryProductRefs(project), [original], '分析板没了只用原图')
    assert.deepEqual(analysisProductRefs(project), [original])
    assert.equal(resolveBoundCanonicalSourcePath(project), original)
    const shot = { id: 's1', productReferenceImagePaths: [missingBoard] } as never
    assert.deepEqual(resolveStoryboardProductRefs(project, shot), [original], '镜头里记的旧分析板也要去掉')

    const board = path.join(dir, 'board.png')
    await writeFile(board, 'board')
    const withBoard = { ...(project as object), boundProductSnapshot: { id: 'p1', analysisBoardPath: board, canonicalSourcePath: board } } as never
    assert.equal(storyboardPrimaryProductRefs(withBoard)[0], board, '分析板还在就优先用')

    const allMissing = { id: 'c2', productReferenceImagePaths: [missingBoard] } as never
    assert.deepEqual(storyboardPrimaryProductRefs(allMissing), [missingBoard], '一张都不在时原样返回')

    assert.deepEqual(
      usableProductGeneratedRefs({ id: 'p1', analysisBoardPath: missingBoard, canonicalSourcePath: original } as never),
      { analysisBoardPath: '', canonicalSourcePath: original },
    )
    const { tmpDir } = getAppPaths()
    assert.ok(!productAnalysisBoardDir('p1').startsWith(tmpDir), '分析板不能再存进临时目录')
    assert.ok(productAnalysisBoardDir('p1').includes('product-library-analysis-board'), '目录名要保留，实况图靠它认分析板')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  console.log('clone missing analysis board smoke ok')
  process.exit(0)
}
main().catch((error) => { console.error(error); process.exit(1) })
