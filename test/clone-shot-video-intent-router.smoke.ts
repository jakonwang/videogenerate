import assert from 'node:assert/strict'

async function main() {
  const { cloneService } = await import('../src/main/modules/clone/service')
  // cloneService 的方法外面包了一层记账（ownCloneSpend），看源码要看包之前的那份
  const { cloneShotVideoMethods } = await import('../src/main/modules/clone/serviceShotVideo')
  assert.equal(typeof cloneService.syncShotVideoTask, 'function')
  const serviceText = String(cloneShotVideoMethods.syncShotVideoTask)
  assert.ok(serviceText.includes("ensureShotVideoState"))
  console.log('clone shot video intent router smoke test passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
