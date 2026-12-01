import assert from 'node:assert/strict'
import { readCloneServiceSource } from './fixtures/cloneServiceSource'
import { readFile } from 'node:fs/promises'

async function main() {
  const source = await readCloneServiceSource()

  assert.match(
    source,
    /async composeCloneFinalVideo\(input:[\s\S]*await reconcileRemoteStoryboardVideosInternal\(input\.cloneProjectId\)[\s\S]*const loadedProject = await cloneRepo\.getProject\(input\.cloneProjectId\)/,
  )

  console.log('clone final compose reconciles shot videos first smoke test passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
