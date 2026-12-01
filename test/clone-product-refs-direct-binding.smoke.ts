import assert from 'node:assert/strict'
import { readCloneServiceSource } from './fixtures/cloneServiceSource'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

async function main() {
  const source = await readCloneServiceSource()

  assert.match(source, /await persistProjectProductRefsDirectly\(project, refs\)/)
  // v5.0.16: the resolver also merges the shot's own product refs; the project's primary refs are still included
  assert.match(source, /\.\.\.storyboardPrimaryProductRefs\(project\)/)
  assert.match(source, /return refs/)
  assert.match(source, /project\.sanitizedProductReferenceImagePaths = normalizedOriginals/)
  assert.doesNotMatch(source, /await sanitizeAndPersistProjectProductRefs\(project, refs\)/)

  console.log('clone product refs direct binding smoke test passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
