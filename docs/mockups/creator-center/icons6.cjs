// Builds icons.js from the app's own lucide icon set.
const fs = require('fs')
const path = require('path')
const N = 'bot,users,send,user-round-plus,package,package-check,video,key-round,message-circle,reply,refresh-cw,clock,calendar-clock,shield-check,shield-alert,bell,check,x,circle-check,circle-alert,trending-up,trending-down,coins,gauge,inbox,crown,sparkles,chevron-right,chevron-left,store,list-checks,layers,zap,pause,hand,settings,wand-sparkles,languages,send-horizontal,house,briefcase-business,user-round,layout-grid,wifi-off,smartphone,mail,arrow-right,info,undo-2,lock,timer,trophy,eye,ban,user-round-check'.split(',')
const o = {}
for (const n of N) {
  const p = path.join(__dirname, '../../../node_modules/lucide-vue-next/dist/esm/icons/' + n + '.js')
  if (!fs.existsSync(p)) { console.log('missing', n); continue }
  const m = /createLucideIcon\("[^"]+", (\[[\s\S]*?\])\);/.exec(fs.readFileSync(p, 'utf8'))
  if (!m) { console.log('bad', n); continue }
  o[n] = eval(m[1]).map(([t, { key, ...a }]) => `<${t} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('')
}
fs.writeFileSync(path.join(__dirname, 'icons6.js'), 'window.ICONS=' + JSON.stringify(o) + ';document.addEventListener("DOMContentLoaded",()=>document.querySelectorAll("i[data-i]").forEach(e=>{e.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${window.ICONS[e.dataset.i]||""}</svg>`}))')
