// Builds icons.js from the app's own lucide icon set.
const fs = require('fs')
const path = require('path')
const N = 'square-kanban,list-filter,crown,arrow-up,arrow-down,badge-check,key-round,copy,git-merge,chart-column,plus,user-round-plus,trophy,circle-dollar-sign,layers,folder-heart,receipt,lock,users,send,message-circle,search,x,check,circle-check,circle-alert,circle-x,store,package,package-check,clock,sparkles,chevron-down,chevron-right,eye,user-round-check,user-round-x,ban,arrow-right,calendar-clock,zap,funnel,list-checks,alarm-clock,timer,refresh-cw,percent,settings,external-link,info,video,truck,bell,coins,trending-up,trending-down,thumbs-up,thumbs-down,shield-check,hand,wallet,repeat,star,bot,gauge,inbox,reply,tag,wand-sparkles,shield-alert,user-plus,languages,pencil,send-horizontal,mail,pause,link,star'.split(',')
const o = {}
for (const n of N) {
  const p = path.join(__dirname, '../../../node_modules/lucide-vue-next/dist/esm/icons/' + n + '.js')
  if (!fs.existsSync(p)) { console.log('missing', n); continue }
  const m = /createLucideIcon\("[^"]+", (\[[\s\S]*?\])\);/.exec(fs.readFileSync(p, 'utf8'))
  if (!m) { console.log('bad', n); continue }
  o[n] = eval(m[1]).map(([t, { key, ...a }]) => `<${t} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('')
}
fs.writeFileSync(path.join(__dirname, 'icons5.js'), 'window.ICONS=' + JSON.stringify(o) + ';document.addEventListener("DOMContentLoaded",()=>document.querySelectorAll("i[data-i]").forEach(e=>{e.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${window.ICONS[e.dataset.i]||""}</svg>`}))')
