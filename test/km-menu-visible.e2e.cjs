/**
 * 每个页面上的「更多」菜单都点开一遍：菜单项必须真的看得见、点得到，不能被卡片裁掉。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/km-menu-visible.e2e.cjs
 */
const assert = require('node:assert/strict')
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

const ROUTES = ['/launch', '/products', '/clone', '/models', '/live-slicer', '/plugins/live-photo-generator', '/plugins/tiktok-creative-studio', '/publish', '/production', '/production/create', '/shops', '/shops/accounts', '/asset-library', '/video-parser']

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-km-menu-'))
  let app
  try {
    app = await electron.launch({ args: [process.env.VG_E2E_MAIN || '.'], cwd: join(__dirname, '..'), env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: join(root, 'data') } })
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    let seen = 0
    for (const route of ROUTES) {
      await page.evaluate((next) => { window.location.hash = `#${next}` }, route)
      await page.waitForTimeout(1500)
      const bad = await page.evaluate(async () => {
        const wait = () => new Promise((done) => setTimeout(done, 120))
        const out = []
        let count = 0
        for (const trigger of [...document.querySelectorAll('.vg-menu-wrap > button')].filter((item) => item.offsetParent && !item.disabled).slice(0, 6)) {
          trigger.scrollIntoView({ block: 'nearest' })
          trigger.click()
          await wait()
          const menu = trigger.parentElement.querySelector('.vg-menu')
          if (!menu) continue
          count += 1
          const box = menu.getBoundingClientRect()
          const hit = document.elementFromPoint(box.left + box.width / 2, box.bottom - 12)
          if (!menu.contains(hit) || box.left < 0 || box.right > innerWidth) out.push(menu.innerText.slice(0, 60))
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await wait()
          if (trigger.parentElement.querySelector('.vg-menu')) trigger.click()
          await wait()
        }
        return { count, out }
      })
      seen += bad.count
      console.log(route, bad.count)
      assert.deepEqual(bad.out, [], `${route}: menus are fully visible`)
    }
    assert.ok(seen >= 3, `only ${seen} menus opened`)
    console.log(`km menus ok (${seen})`)
  } finally {
    await app?.close().catch(() => undefined)
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
