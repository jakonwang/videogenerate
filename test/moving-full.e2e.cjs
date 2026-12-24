/**
 * 搬家全流程：真实 Electron + 临时云端。旧电脑打包 → 新电脑恢复 → 新电脑接手 → 旧电脑再打开也不干活 → 旧电脑换回 → 新电脑自动停下。
 * 两台「电脑」是两个临时数据目录，不碰真实数据。
 * Usage: npx electron-vite build && node test/moving-full.e2e.cjs
 */
const assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const { generateKeyPairSync } = require('node:crypto')
const { existsSync, readdirSync } = require('node:fs')
const { mkdir, mkdtemp, writeFile, readFile } = require('node:fs/promises')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { _electron: electron } = require('playwright')

const TSX = path.join(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx')

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
    server.on('error', reject)
  })
}

async function waitForHealth(base) {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`${base}/api/v1/health`)
      if (res.ok) return
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('cloud server did not start')
}

function startCloud(env) {
  const child = spawn(TSX, ['services/cloud/server.ts'], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' })
  child.stdout.on('data', () => {})
  child.stderr.on('data', (chunk) => {
    const text = String(chunk)
    if (!/ExperimentalWarning|trace-warnings/.test(text)) process.stderr.write(`[cloud] ${text}`)
  })
  return child
}

function stopCloud(child) {
  if (!child || child.exitCode !== null) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'])
  else child.kill('SIGTERM')
}

async function until(what, check, ms = 60_000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await Promise.resolve().then(check).catch((error) => String(error?.message || error))
    if (last === true) return
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`等不到：${what}（${JSON.stringify(last)}）`)
}

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vg-moving-e2e-'))
  const cloudData = path.join(root, 'cloud')
  const oldPc = path.join(root, 'old-pc')
  const newPc = path.join(root, 'new-pc')
  const usb = path.join(root, 'usb')
  for (const dir of [cloudData, path.join(oldPc, '.videogenerate', 'db'), path.join(oldPc, '.videogenerate', 'viral-shoot'), newPc, usb]) await mkdir(dir, { recursive: true })
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const privatePath = path.join(cloudData, 'ent.pem')
  await writeFile(privatePath, privateKey.export({ type: 'pkcs8', format: 'pem' }))
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const cloudEnv = { ...process.env, CLOUD_DATA_DIR: cloudData, CLOUD_PORT: String(port), CLOUD_HOST: '127.0.0.1', CLOUD_PAY_MOCK: '1', CLOUD_ENTITLEMENT_PRIVATE_KEY: privatePath }
  const cloud = startCloud(cloudEnv)
  const apps = new Set()
  try {
    await waitForHealth(base)
    const account = 'owner@e2e.test'
    const password = `owner-${Date.now()}`
    const admin = spawnSync(TSX, ['services/cloud/scripts/create-admin.ts'], { cwd: process.cwd(), env: { ...cloudEnv, CLOUD_ADMIN_ACCOUNT: account, CLOUD_ADMIN_PASSWORD: password }, shell: process.platform === 'win32', encoding: 'utf8' })
    assert.equal(admin.status, 0, admin.stderr)

    const env = { ...process.env, VG_CLOUD_API_BASE: base, VG_ENTITLEMENT_PUBLIC_KEY_PEM: publicPem, VG_TEST_NO_RELAUNCH: '1', ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
    delete env.VIDEOGENERATE_DATA_DIR
    const open = async (userData) => {
      const app = await electron.launch({ args: [process.env.VG_TEST_OUT ? path.resolve(process.env.VG_TEST_OUT, 'main', 'bootstrap.js') : '.'], cwd: process.cwd(), env: { ...env, VIDEOGENERATE_USER_DATA_DIR: userData }, timeout: 60_000 })
      const seat = { app, closed: false }
      app.on('close', () => { seat.closed = true })
      apps.add(seat)
      return seat
    }
    const pageOf = async (seat, name) => {
      let found
      await until(`${name} 窗口`, () => { found = seat.app.windows().find((page) => page.url().includes(name)); return Boolean(found) })
      await found.waitForLoadState('domcontentloaded')
      return found
    }
    const viewOf = (page) => page.evaluate(() => window.api.moving.getView())
    const login = (page) => page.evaluate((input) => window.api.cloud.login(input), { account, password })
    const pick = (seat, dir) => seat.app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }) }, dir)
    const duty = async (userData) => JSON.parse(await readFile(path.join(userData, 'duty.json'), 'utf8'))
    const step = (text) => console.log(`  ✓ ${text}`)

    // 旧电脑：放一个素材和一条带位置的记录
    const oldData = path.join(oldPc, '.videogenerate')
    const clip = path.join(oldData, 'viral-shoot', 'clip.mp4')
    await writeFile(clip, Buffer.alloc(3_000_000, 7))
    await writeFile(path.join(oldData, 'db', 'moving-e2e.json'), JSON.stringify({ file: clip }))

    let a = await open(oldPc)
    let page = await pageOf(a, 'index.html')
    assert.equal((await login(page)).ok, true)
    assert.equal(existsSync(path.join(oldPc, 'duty.json')), false, '没打过包的电脑不该有交接记录')
    await page.evaluate(() => localStorage.setItem('moving-e2e-pref', 'kept'))
    await pick(a, usb)
    const picked = await page.evaluate(() => window.api.moving.pickPackDest())
    assert.equal(picked.ok, true, picked.error)
    const pack = picked.plan.dest
    const started = await page.evaluate((dest) => window.api.moving.startPack({ dest }), pack)
    assert.equal(started.ok, true, started.error)
    await until('旧电脑退出', () => a.closed)
    step('旧电脑开始打包并重启')

    a = await open(oldPc)
    page = await pageOf(a, 'moving.html')
    await until('打包完成', async () => { const view = await viewOf(page); return view.screen === 'standby' && view.reason === 'packed' ? true : view })
    assert.equal(a.app.windows().length, 1, '待命时只能有搬家小窗口')
    assert.ok(existsSync(path.join(pack, 'klipmill-move.json')))
    step('打包完成，旧电脑待命')

    // 恢复到一半发现包不在了：能取消，只清半成品，软件照常打开
    const newDataDir = path.join(newPc, '.videogenerate')
    await mkdir(`${newDataDir}.incoming`, { recursive: true })
    await mkdir(newDataDir, { recursive: true })
    await writeFile(path.join(newDataDir, 'mine.txt'), 'mine')
    await writeFile(path.join(newPc, 'duty.json'), JSON.stringify({ installId: 'new-pc', role: 'active', job: { kind: 'restore', source: path.join(usb, 'gone'), target: newDataDir, startedAt: 1 } }))
    let b = await open(newPc)
    page = await pageOf(b, 'moving.html')
    await until('提示包找不到', async () => { const view = await viewOf(page); return view.screen === 'job-failed' ? true : view })
    await page.evaluate(() => window.api.moving.cancelJob()).catch(() => undefined) // 软件跟着就退出，可能来不及回话
    await until('取消后重启', () => b.closed)
    assert.equal(existsSync(`${newDataDir}.incoming`), false)
    assert.equal(await readFile(path.join(newDataDir, 'mine.txt'), 'utf8'), 'mine')
    step('恢复失败能取消，原来的数据没动')

    b = await open(newPc)
    page = await pageOf(b, 'index.html')
    assert.equal((await login(page)).ok, true)
    await pick(b, usb)
    const found = await page.evaluate(() => window.api.moving.pickPackage())
    assert.equal(found.ok, true, found.error)
    const restore = await page.evaluate((input) => window.api.moving.startRestore(input), { source: found.info.source, target: found.info.target })
    assert.equal(restore.ok, true, restore.error)
    await until('新电脑退出', () => b.closed)
    b = await open(newPc)
    await until('恢复完成并重启', () => b.closed || viewOf(b.app.windows()[0]), 90_000)
    b = await open(newPc)
    page = await pageOf(b, 'moving.html')
    await until('新电脑等着接手', async () => { const view = await viewOf(page); return view.screen === 'standby' && view.reason === 'restored' && view.loggedIn ? true : view })
    const newData = path.join(newPc, '.videogenerate')
    const moved = JSON.parse(await readFile(path.join(newData, 'db', 'moving-e2e.json'), 'utf8')).file
    assert.equal(path.resolve(moved), path.resolve(newData, 'viral-shoot', 'clip.mp4'))
    assert.ok(existsSync(moved))
    assert.ok(readdirSync(newPc).some((name) => name.startsWith('.videogenerate.before-move-')), '新电脑原来的数据要留着')
    step('数据恢复到新位置，路径改对，原来的数据留着')

    assert.equal((await page.evaluate(() => window.api.moving.takeOver())).ok, true)
    page = await pageOf(b, 'index.html')
    assert.equal((await duty(newPc)).role, 'active')
    assert.equal(await page.evaluate(() => localStorage.getItem('moving-e2e-pref')), 'kept')
    assert.equal(a.app.windows().length, 1)
    step('新电脑接手，照常打开，界面偏好也在')

    await a.app.close()
    a = await open(oldPc)
    page = await pageOf(a, 'moving.html')
    await until('旧电脑仍待命', async () => { const view = await viewOf(page); return view.screen === 'standby' ? true : view })
    step('旧电脑再打开也不干活')

    assert.equal((await page.evaluate(() => window.api.moving.takeOver())).ok, true)
    await until('新电脑发现被接手，自己停下', () => b.closed, 90_000)
    assert.equal((await duty(newPc)).role, 'standby')
    assert.equal((await duty(oldPc)).role, 'standby', '对方没确认停下之前，旧电脑不能先干活')
    b = await open(newPc)
    await pageOf(b, 'moving.html')
    await pageOf(a, 'index.html')
    assert.equal((await duty(oldPc)).role, 'active')
    step('换回旧电脑：等新电脑停下后才开始')
    console.log('搬家全流程通过')
  } finally {
    for (const seat of apps) if (!seat.closed) await seat.app.close().catch(() => undefined)
    stopCloud(cloud)
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
