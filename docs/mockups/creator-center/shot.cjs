const { chromium } = require('playwright')
;(async () => {
  const b = await chromium.launch()
  const p = await b.newPage({ viewport: { width: 1500, height: 900 } })
  const errs = []
  p.on('pageerror', (e) => errs.push(e.message))
  p.on('requestfailed', (r) => errs.push('failed ' + r.url()))
  await p.goto('file:///' + __dirname.replace(/\\/g, '/') + '/v1.html')
  await p.waitForTimeout(500)
  const s = await p.$$('.screen')
  const names = ['1-达人广场', '2-快速选前N个', '3-我的达人', '4-导入指定达人', '5-达人库竞品达人', '6-导出']
  for (let i = 0; i < s.length; i++) await s[i].screenshot({ path: __dirname + '/' + names[i] + '.png' })
  console.log(s.length, errs)
  await b.close()
})()
