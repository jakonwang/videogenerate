const { chromium } = require('playwright')
;(async () => {
  const b = await chromium.launch()
  const p = await b.newPage({ viewport: { width: 1500, height: 900 } })
  const errs = []
  p.on('pageerror', (e) => errs.push(e.message))
  p.on('requestfailed', (r) => errs.push('failed ' + r.url()))
  await p.goto('file:///' + __dirname.replace(/\\/g, '/') + '/v2.html')
  await p.waitForTimeout(500)
  const s = await p.$$('.screen')
  const names = ['v2-1-选达人勾选', 'v2-2a-邀约选商品', 'v2-2b-邀约写内容', 'v2-2c-邀约确认', 'v2-2d-发私信', 'v2-3-任务', 'v2-4-消息', 'v2-5-效果']
  for (let i = 0; i < s.length; i++) await s[i].screenshot({ path: __dirname + '/' + names[i] + '.png' })
  console.log(s.length, errs)
  await b.close()
})()
