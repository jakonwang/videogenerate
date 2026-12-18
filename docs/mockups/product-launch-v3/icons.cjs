// Builds icons.js from the app's own lucide icon set.
const fs = require('fs')
const path = require('path')
const N = 'image,images,globe,clapperboard,package,upload,check,x,send,clock,calendar-clock,shield-check,shield-alert,pause,play,store,smartphone,camera,sparkles,zap,list-checks,chevron-right,chevron-down,eye,ruler,gallery-vertical,hand,user-round,circle-alert,circle-check,timer,info,settings,file-text,copy,download,bell,ban,refresh-cw,box,languages,grip-vertical,mouse-pointer-click,inbox,house,layout-grid,wand-sparkles,link-2,lock,plus,minus,arrow-right,triangle-alert,trending-up,film'.split(',')
const o = {}
for (const n of N) {
  const p = path.join(__dirname, '../../../node_modules/lucide-vue-next/dist/esm/icons/' + n + '.js')
  if (!fs.existsSync(p)) { console.log('missing', n); continue }
  const m = /createLucideIcon\("[^"]+", (\[[\s\S]*?\])\);/.exec(fs.readFileSync(p, 'utf8'))
  if (!m) { console.log('bad', n); continue }
  o[n] = eval(m[1]).map(([t, { key, ...a }]) => `<${t} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('')
}
fs.writeFileSync(path.join(__dirname, 'icons.js'), 'window.ICONS=' + JSON.stringify(o) + ';document.addEventListener("DOMContentLoaded",()=>document.querySelectorAll("i[data-i]").forEach(e=>{e.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${window.ICONS[e.dataset.i]||""}</svg>`}))')
