/**
 * 商品分析板存在临时目录里，被清理后要退回商品原图；以前会当成「没有商品参考图」，创建参考图任务直接报错。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { resolveLivePhotoProductReferencePaths, hasLivePhotoStructuredProductReference } from '../src/main/modules/live-photo/videoPrompts'

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vg-lp-board-'))
  try {
    const original = path.join(dir, 'original.png')
    const board = path.join(dir, 'tmp', 'p1_analysis_board_1.png')
    await writeFile(original, 'x')
    const product = { id: 'p1', name: 'A-291', analysisBoardPath: board, canonicalSourcePath: original, livePhotoReferenceImagePath: original } as never
    assert.equal(hasLivePhotoStructuredProductReference(product), true)
    assert.deepEqual(resolveLivePhotoProductReferencePaths(product), [original], '分析板没了用原图')
    await writeFile(path.join(dir, 'board.png'), 'b')
    const withBoard = { ...(product as object), analysisBoardPath: path.join(dir, 'board.png') } as never
    assert.deepEqual(resolveLivePhotoProductReferencePaths(withBoard), [path.join(dir, 'board.png')], '分析板还在就优先用')
    assert.deepEqual(resolveLivePhotoProductReferencePaths({ id: 'p2', name: 'x' } as never), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  console.log('live-photo missing analysis board smoke ok')
  process.exit(0)
}
main().catch((error) => { console.error(error); process.exit(1) })
