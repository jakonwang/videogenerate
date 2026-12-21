// Builds icons.js from the app's own lucide icon set.
const fs = require('fs')
const path = require('path')
const N = 'scissors,film,play,pause,check,x,layers,package,trash-2,ellipsis,folder-open,refresh-cw,wand-sparkles,clapperboard,house,bot,store,box,chart-column,search,send,images,chevron-down,chevron-left,chevron-right,arrow-left,circle-check,captions,layout-grid,volume-2,maximize,file-up,users,headphones,trophy,external-link,clock,scroll-text,cloud'.split(',')
const o = {}
for (const n of N) {
  const p = path.join(__dirname, '../../../node_modules/lucide-vue-next/dist/esm/icons/' + n + '.js')
  if (!fs.existsSync(p)) { console.log('missing', n); continue }
  const m = /createLucideIcon\("[^"]+", (\[[\s\S]*?\])\);/.exec(fs.readFileSync(p, 'utf8'))
  if (!m) { console.log('bad', n); continue }
  o[n] = eval(m[1]).map(([t, { key, ...a }]) => `<${t} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('')
}
fs.writeFileSync(path.join(__dirname, 'icons.js'), 'window.ICONS=' + JSON.stringify(o) + ';window.paintIcons=()=>document.querySelectorAll("i[data-i]").forEach(e=>{e.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${window.ICONS[e.dataset.i]||""}</svg>`})')
