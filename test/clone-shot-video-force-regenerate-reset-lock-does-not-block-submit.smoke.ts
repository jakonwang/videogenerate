import assert from 'node:assert/strict'
import { readCloneServiceSource } from './fixtures/cloneServiceSource'

async function main() {
  const source = await readCloneServiceSource()

  // The guard: a force regenerate whose previous record has no task and no finished file (a reset, or a submit
  // that never got a task) must not be blocked by the old submission lock. Conditions checked one by one so the
  // order they are written in does not matter.
  const start = source.indexOf('const resetSubmissionLockOnly =')
  assert.ok(start >= 0, 'resetSubmissionLockOnly guard exists')
  const end = source.indexOf('if (!resetSubmissionLockOnly', start)
  assert.ok(end > start, 'the guard is used right after it is computed')
  const guard = source.slice(start, end)
  assert.match(guard, /input\.forceRegenerate/)
  assert.match(guard, /!String\(existing\.taskId \|\| ''\)\.trim\(\)/)
  assert.match(guard, /!String\(existing\.videoPath \|\| existing\.localPath/)
  assert.match(guard, /sourceEvent \|\| ''\)\.trim\(\)\.toLowerCase\(\) === 'force_regenerate_reset'/)
  assert.match(
    source,
    /if \(!resetSubmissionLockOnly && isShotVideoSubmissionLocked\(existing, submissionFingerprint\)\)/,
  )

  console.log('clone shot video force regenerate reset lock does not block submit smoke test passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
