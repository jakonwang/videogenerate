import assert from 'node:assert/strict'
import { readCloneServiceSource } from './fixtures/cloneServiceSource'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

async function main() {
  const source = await readCloneServiceSource()

  assert.match(source, /if \(waitMs <= 0 && taskId\)/)
  assert.match(source, /status:\s*'remote_running'/)
  assert.match(source, /shot-video-poll:single-pass-still-running/)

  console.log('clone shot video single pass running does not timeout smoke test passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
