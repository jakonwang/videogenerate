// Builds icons.js from the app's own lucide icon set.
const fs = require('fs')
const path = require('path')
const N = 'users,user-plus,send,message-circle,search,x,check,circle-check,circle-alert,circle-x,store,package,package-plus,package-minus,clock,sparkles,chevron-down,chevron-right,shield-alert,eye,user-round-check,user-round-x,plus,ban,arrow-right,inbox,calendar,calendar-clock,layers,history,zap,funnel,list-checks,trash-2,repeat,merge,eraser,gauge,hourglass,alarm-clock,pause,play,timer,refresh-cw,percent,settings,external-link,chart-column,square-check,list-plus,undo-2,info,video,shopping-bag,file-text'.split(',')
const o = {}
for (const n of N) {
  const p = path.join(__dirname, '../../../node_modules/lucide-vue-next/dist/esm/icons/' + n + '.js')
  if (!fs.existsSync(p)) { console.log('missing', n); continue }
  const m = /createLucideIcon\("[^"]+", (\[[\s\S]*?\])\);/.exec(fs.readFileSync(p, 'utf8'))
  if (!m) { console.log('bad', n); continue }
  o[n] = eval(m[1]).map(([t, { key, ...a }]) => `<${t} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('')
}
fs.writeFileSync(path.join(__dirname, 'icons2.js'), 'window.ICONS=' + JSON.stringify(o) + ';document.addEventListener("DOMContentLoaded",()=>document.querySelectorAll("i[data-i]").forEach(e=>{e.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${window.ICONS[e.dataset.i]||""}</svg>`}))')
