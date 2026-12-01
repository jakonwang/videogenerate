import assert from 'node:assert/strict'
import { readCloneServiceSource } from './fixtures/cloneServiceSource'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

async function main() {
  const source = await readCloneServiceSource()

  const ensureSegmentTaskBlockMatch = source.match(
    // `created` is declared before the call since v4.2.0 (retry path), so match the assignment with or without const
    /async function ensureAi666SegmentVideoTask[\s\S]*?(?:const )?created = await createAi666VideoTask\(\{([\s\S]*?)\}\)/,
  )
  assert.ok(ensureSegmentTaskBlockMatch, '未找到 ensureAi666SegmentVideoTask 的提交代码块')

  const submitBlock = ensureSegmentTaskBlockMatch[1]
  assert.match(submitBlock, /lastImage:\s*uploadedLastFrameImage/)
  assert.doesNotMatch(submitBlock, /lastImage:\s*undefined/)

  assert.match(source, /uploadedLastFrameImage/)
  assert.match(source, /hasLastFramePath:\s*Boolean\(input\.lastFramePath\)/)
  assert.match(source, /lastImageSent:\s*Boolean\(uploadedLastFrameImage\)/)

  console.log('clone shot video start-end submit includes last image smoke test passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
