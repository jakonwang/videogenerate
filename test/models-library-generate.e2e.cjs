/**
 * 模特库「生成模特」桌面端界面回归：打开新建弹窗 → 上传参考模特图 → 点生成，
 * 检查界面按所选数量（默认 3 个）发出生成请求、参数带上参考图，完成后弹窗关闭并提示结果。
 *
 * 不登录云端、不调真实模型：用关授权的构建 + 临时数据目录，并在主进程里把
 * clone:generateModelIdentityPack 换成只记录参数的假处理器（真实生成由各平台冒烟测试覆盖）。
 * 用法：VG_LICENSE_MODE=off npx electron-vite build && node test/models-library-generate.e2e.cjs [截图目录]
 */
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { _electron: electron } = require('playwright')
const ffmpeg = require('ffmpeg-static')

const ROOT = path.resolve(__dirname, '..')

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'videogen-models-library-'))
  const dataDir = path.join(root, '.videogenerate')
  const shots = process.argv[2] || path.join(root, 'shots')
  fs.mkdirSync(shots, { recursive: true })
  const testImage = path.join(root, 'model-reference.png')
  execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=720x1280', '-frames:v', '1', testImage], { stdio: 'ignore' })

  const errors = []
  let app
  try {
    app = await electron.launch({
      args: ['.'],
      cwd: ROOT,
      env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir },
    })
    const page = await app.firstWindow()
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')

    // 主进程：生成接口只记录请求，不出网
    await app.evaluate(({ ipcMain }) => {
      globalThis.__e2eModelCalls = []
      ipcMain.removeHandler('clone:generateModelIdentityPack')
      ipcMain.handle('clone:generateModelIdentityPack', async (_event, payload) => {
        globalThis.__e2eModelCalls.push(payload)
        return { ok: true }
      })
    })
    // 生成按钮要求图片平台已配好 Key（假 Key，请求已被上面拦下）
    await page.evaluate(async () => {
      const current = await window.api.clone.getModelCredentials()
      await window.api.clone.setModelCredentials({ ...current, imageProviderPrimary: 'openai', openaiApiKey: 'sk-e2e-not-used' })
    })

    await page.evaluate(() => { window.location.hash = '#/models' })
    await page.waitForSelector('[data-testid="models-library-page"]', { timeout: 30000 })
    await page.screenshot({ path: path.join(shots, '01-models-home.png') })

    await page.click('[data-testid="models-open-create"]')
    await page.waitForSelector('[data-testid="models-create-dialog"]', { timeout: 10000 })
    const submit = page.locator('[data-testid="models-generate-submit"]')
    assert.equal(await submit.isDisabled(), true, 'generate is disabled until a reference image is uploaded')
    await page.screenshot({ path: path.join(shots, '02-create-dialog.png') })

    await page.evaluate((image) => { window.__VG_TEST_pickFiles = async () => [image] }, testImage)
    await page.click('[data-testid="models-upload-main"]')
    await page.waitForFunction(() => !document.querySelector('[data-testid="models-generate-submit"]')?.disabled, null, { timeout: 10000 })
    await page.screenshot({ path: path.join(shots, '03-main-uploaded.png') })

    await submit.click()
    await page.waitForSelector('[data-testid="models-create-dialog"]', { state: 'detached', timeout: 30000 })
    await page.waitForFunction(() => /成功 \d+ 个|新模特已加入/.test(document.querySelector('.models-toast')?.textContent || ''), null, { timeout: 15000 })
    const toast = String(await page.locator('.models-toast').textContent()).trim()
    await page.screenshot({ path: path.join(shots, '04-after-generate.png') })

    const calls = await app.evaluate(() => globalThis.__e2eModelCalls)
    assert.equal(calls.length, 3, `default batch generates 3 models, got ${calls.length}`)
    assert.ok(toast.includes('成功 3 个'), `toast reports the batch result: ${toast}`)
    const taskIds = new Set()
    for (const call of calls) {
      assert.equal(call.purpose, 'model_library')
      assert.deepEqual(call.modelReferenceImagePaths, [testImage], 'request carries the uploaded reference image')
      assert.equal(call.imageProviderPrimary, 'openai')
      assert.ok(call.modelTaskId, 'each request has its own model task')
      taskIds.add(call.modelTaskId)
    }
    assert.equal(taskIds.size, 3, 'three distinct model tasks')
    const tasks = await page.evaluate(async () => await window.api.clone.listModelTasks?.())
    if (Array.isArray(tasks)) {
      for (const id of taskIds) assert.ok(tasks.some((task) => task.id === id), `model task ${id} saved locally`)
    }

    assert.deepEqual(errors, [], `renderer errors: ${errors.join('\n')}`)
    console.log(`models library generate e2e: ok (${toast}; screenshots in ${shots})`)
  } finally {
    await app?.close().catch(() => undefined)
    if (!process.argv[2]) fs.rmSync(root, { recursive: true, force: true })
  }
}

main().then(() => process.exit(0)).catch((error) => {
  console.error('[models-library-generate] failed:', error)
  process.exit(1)
})
