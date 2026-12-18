// Builds icons.js from the app's own lucide icon set.
const fs = require('fs')
const path = require('path')
const N = 'users,user-plus,send,message-circle,mail,search,x,check,circle-check,circle-alert,store,package,clock,sparkles,chevron-down,chevron-right,star,shield-alert,trending-up,eye,user-round-check,plus,ban,arrow-right,inbox,copy,calendar,globe,database,clipboard-paste,upload,download,bookmark,sliders-horizontal,layers,user-search,radar,link,history,zap,funnel,list,users-round,folder-plus,wand-sparkles,arrow-up-down,phone,video,shopping-bag,file-text,trophy,rotate-ccw'.split(',')
const o = {}
for (const n of N) {
  const p = path.join(__dirname, '../../../node_modules/lucide-vue-next/dist/esm/icons/' + n + '.js')
  if (!fs.existsSync(p)) { console.log('missing', n); continue }
  const m = /createLucideIcon\("[^"]+", (\[[\s\S]*?\])\);/.exec(fs.readFileSync(p, 'utf8'))
  if (!m) { console.log('bad', n); continue }
  o[n] = eval(m[1]).map(([t, { key, ...a }]) => `<${t} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('')
}
fs.writeFileSync(path.join(__dirname, 'icons.js'), 'window.ICONS=' + JSON.stringify(o) + ';document.addEventListener("DOMContentLoaded",()=>document.querySelectorAll("i[data-i]").forEach(e=>{e.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${window.ICONS[e.dataset.i]||""}</svg>`}))')
