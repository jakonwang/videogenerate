import assert from 'node:assert/strict'
import { readCloneServiceSourceSync } from './fixtures/cloneServiceSource'
import { readFileSync } from 'node:fs'

const source = readCloneServiceSourceSync()

assert.match(
  source,
  /const cachedClip = input\.forceRegenerate \? null : getCachedCloudClipResult\(item, cloudClipHash\)/,
)

console.log('clone shot video force regenerate bypasses cloud cache smoke test passed')
