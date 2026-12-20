// Builds icons.js from the app's own lucide icon set.
const fs = require('fs')
const path = require('path')
const N = 'scissors,film,play,check,x,triangle-alert,sparkles,music,shuffle,layers,package,trash-2,captions,ellipsis,grid-2x2,list,folder-open,refresh-cw,wand-sparkles,clapperboard,layout-dashboard,layout-template,list-video,house,bot,store,box,chart-column,search,send,images,eye-off,type,arrow-right,scan-search,camera,image,chevron-down,info,circle-check,square-check,image-plus,repeat,ban,undo-2,copy-plus,play-square,user-round,settings,languages,ear,hand,gem'.split(',')
const o = {}
for (const n of N) {
  const p = path.join(__dirname, '../../../node_modules/lucide-vue-next/dist/esm/icons/' + n + '.js')
  if (!fs.existsSync(p)) { console.log('missing', n); continue }
  const m = /createLucideIcon\("[^"]+", (\[[\s\S]*?\])\);/.exec(fs.readFileSync(p, 'utf8'))
  if (!m) { console.log('bad', n); continue }
  o[n] = eval(m[1]).map(([t, { key, ...a }]) => `<${t} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('')
}
fs.writeFileSync(path.join(__dirname, 'icons.js'), 'window.ICONS=' + JSON.stringify(o) + ';document.addEventListener("DOMContentLoaded",()=>document.querySelectorAll("i[data-i]").forEach(e=>{e.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${window.ICONS[e.dataset.i]||""}</svg>`}))')
