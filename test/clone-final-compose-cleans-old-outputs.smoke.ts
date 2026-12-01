import assert from 'node:assert/strict'
import { readCloneServiceSource } from './fixtures/cloneServiceSource'
import { readFile } from 'node:fs/promises'

async function main() {
  const source = await readCloneServiceSource()

  assert.match(
    source,
    /if \(finalOutputPath\) \{\s*await cleanupCloneOutputArtifacts\(\{\s*outputDir: String\(input\.outputDir \|\| latest\.outputDir \|\| ''\)\.trim\(\),\s*keepVideoPath: finalOutputPath,\s*keepReportPath: String\(rendered\.reportPath \|\| ''\)\.trim\(\),\s*\}\)\s*\}/,
  )

  console.log('clone final compose cleans old outputs smoke test passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
