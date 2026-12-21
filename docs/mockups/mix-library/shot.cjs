const { chromium } = require('playwright')
;(async () => {
  const b = await chromium.launch()
  const p = await b.newPage({ viewport: { width: 1560, height: 900 } })
  const errs = []
  p.on('pageerror', (e) => errs.push(e.message))
  p.on('requestfailed', (r) => errs.push('failed ' + r.url()))
  await p.goto('file:///' + __dirname.replace(/\\/g, '/') + '/v1.html')
  await p.waitForTimeout(800)
  const s = await p.$$('.screen')
  const names = ['1-成片库', '2-点开看成片', '3-发布时选混剪成片', '4-任务完成页']
  for (let i = 0; i < s.length; i++) await s[i].screenshot({ path: __dirname + '/' + names[i] + '.png' })
  console.log(s.length, errs)
  await b.close()
})()
