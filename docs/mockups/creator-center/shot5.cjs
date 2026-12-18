const { chromium } = require('playwright')
;(async () => {
  const b = await chromium.launch()
  const p = await b.newPage({ viewport: { width: 1500, height: 900 } })
  const errs = []
  p.on('pageerror', (e) => errs.push(e.message))
  p.on('requestfailed', (r) => errs.push('failed ' + r.url()))
  await p.goto('file:///' + __dirname.replace(/\\/g, '/') + '/v5.html')
  await p.waitForTimeout(500)
  const s = await p.$$('.screen')
  const names = ['v5-1-智能名单', 'v5-2-阶段看板', 'v5-3-达人一本账', 'v5-4-邀约效果', 'v5-5-升降级规则', 'v5-6-授权码']
  for (let i = 0; i < s.length; i++) await s[i].screenshot({ path: __dirname + '/' + names[i] + '.png' })
  console.log(s.length, errs)
  await b.close()
})()
