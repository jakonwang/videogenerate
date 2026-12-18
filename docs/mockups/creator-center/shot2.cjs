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
  const names = ['v2-1-邀约组', 'v2-2-清理', 'v2-3-补满', 'v2-4-改商品', 'v2-5-跟进和定时', 'v2-6-任务']
  for (let i = 0; i < s.length; i++) await s[i].screenshot({ path: __dirname + '/' + names[i] + '.png' })
  console.log(s.length, errs)
  await b.close()
})()
