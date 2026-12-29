/** 成员能打开哪些页面：每个地址都登记过，内置角色、限定店铺、看不到利润时显示对的结果，店主什么都不拦。 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { TEAM_FEATURES, TEAM_PRESET_ROLES, type TeamAccess } from '../src/shared/cloud/team'
import { checkCall, pageDenied, pageNeed } from '../src/renderer/src/lib/teamAccess'
import { makePassword } from '../src/renderer/src/ui/components/team/teamClient'

function as(roleId: string, patch: Partial<TeamAccess> = {}): TeamAccess {
  const role = TEAM_PRESET_ROLES.find((item) => item.id === roleId)!
  return { ...role, memberId: 'm1', name: '小林', roleId, roleName: role.name, shops: null, dailyPoints: null, ...patch } as TeamAccess
}
const open = (access: TeamAccess, path: string) => !pageDenied(path, access)

// 路由里的每个地址都要登记，漏了成员就打不开
const paths = (file: string) => [...readFileSync(file, 'utf8').matchAll(/path: *['"]([^'"]*)['"]/g)].map((match) => `/${match[1]!.replace(/^\//, '')}`)
const all = [...paths('src/renderer/src/router/index.ts'), ...paths('apps/mobile/src/router.ts')].filter((path) => !path.includes('pathMatch'))
assert.ok(all.length > 80, '读到了路由')
assert.deepEqual([...new Set(all.filter((path) => !pageNeed(path.replace(/:\w+/g, 'x'))))], [], '没登记的页面')
for (const path of [...all, '/没有这页']) assert.equal(pageDenied(path, null), null, '店主不拦')

const editor = as('editor')
assert.ok(open(editor, '/clone/abc') && open(editor, '/garment-studio?x=1') && open(editor, '/'))
for (const path of ['/billing', '/producer', '/plugins/tiktok-gmv-max-optimizer', '/shops', '/insights-live', '/ai-manager', '/没有这页']) assert.ok(!open(editor, path), `剪辑打不开 ${path}`)
assert.ok(open(as('advertiser'), '/gmv') && !open(as('advertiser'), '/publish-x'))
assert.ok(open(as('creatorCare'), '/creators') && !open(as('creatorCare'), '/sales'))
assert.deepEqual(pageDenied('/ai-manager', as('advertiser')), { kind: 'switch', name: 'approve' })

// 限定店铺、看不到利润：按规则表关掉
const deputy = as('deputy')
const oneShop = as('deputy', { shops: [{ key: 'a', name: '店铺 A' }] })
const noProfit = as('deputy', { switches: deputy.switches.filter((name) => name !== 'seeProfit') })
for (const path of ['/ai-manager', '/insights', '/insights-live']) {
  assert.ok(open(deputy, path), `${path} 全部店铺能看`)
  assert.deepEqual(pageDenied(path, oneShop), { kind: 'shops' }, `${path} 限定店铺`)
  // 直播页里「自己的直播号」不用看利润：看不到利润的人也能进，只是没有「全部直播」
  if (path === '/insights-live') assert.ok(open(noProfit, path) && !checkCall('tiktokGmvMax.getLiveBoard', noProfit).ok && checkCall('liveAccounts.overview', noProfit).ok)
  else assert.deepEqual(pageDenied(path, noProfit), { kind: 'switch', name: 'seeProfit' }, `${path} 看不到利润`)
}
assert.deepEqual(pageDenied('/production/mix/insights', oneShop), { kind: 'shops' })
// 商品管理留着（店铺商品、上架草稿按店过滤），里面的一键上新关掉
assert.ok(checkCall('storeProducts.list', oneShop).ok && checkCall('listingDrafts.create', oneShop).ok && !checkCall('productLaunch.create', oneShop).ok)
assert.ok(open(oneShop, '/production/library') && open(oneShop, '/production/mix') && open(oneShop, '/shops') && open(oneShop, '/launch'))
for (const call of ['brandTemplates.state', 'productLaunch.list', 'productCodes.board', 'sellerInventory.addMove', 'tiktokGmvMax.setEmergencyStop', 'tiktokGmvMax.runSyncJob', 'liveAccounts.overview'] as const) {
  assert.ok(checkCall(call, deputy).ok, `${call} 全部店铺能用`)
  assert.ok(!checkCall(call, oneShop).ok, `${call} 限定店铺不能用`)
  assert.ok(checkCall(call, null).ok)
}
for (const call of ['sellerInventory.getRealProfit', 'listingDrafts.reprice', 'tiktokCreatorHub.ledgerList', 'tiktokGmvMax.getCoachWorkspace', 'tiktokGmvMax.getProductCostPage'] as const) assert.ok(!checkCall(call, noProfit).ok && checkCall(call, deputy).ok, call)

// 有每天点数上限的，不能让后台接着花店主的点数
const capped = as('deputy', { dailyPoints: 500 })
for (const call of ['contentHub.aiManagerRun', 'contentHub.aiManagerApprove', 'contentHub.aiManagerApproveAll', 'contentHub.aiManagerStockRestart'] as const) {
  const check = checkCall(call, capped)
  assert.ok(checkCall(call, deputy).ok && !check.ok && check.reason.includes('点数上限'), call)
}

const passwords = new Set(Array.from({ length: 200 }, () => makePassword()))
assert.equal(passwords.size, 200)
for (const text of passwords) assert.ok(text.length >= 10 && /[a-z]/.test(text) && /[A-Z]/.test(text) && /\d/.test(text))
assert.equal(TEAM_FEATURES.length, 7)
console.log('team-pages smoke: ok')
