import assert from 'node:assert/strict'
import { readCloneServiceSource } from './fixtures/cloneServiceSource'
import { readFile } from 'node:fs/promises'

async function main() {
  const source = await readCloneServiceSource()

  assert.match(
    source,
    /const savedProject = await cloneRepo\.upsertProject\(latestProject\)\s*(?:rememberJobMember\([^\n]*\)\s*)?scheduleRemoteStoryboardVideoReconcile\(savedProject\.id, 0\)\s*return savedProject/,
  )

  console.log('clone shot video force regenerate schedules reconcile smoke test passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
