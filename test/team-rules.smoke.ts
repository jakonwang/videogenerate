/**
 * 子账号规则表：源码里的每个电脑端通道、代办方法、同步集合都要登记；再按六个内置角色抽查关键操作。
 * 不启动软件，只读源码。
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { RELAY_MODULES, relayAllows, relayChannel, type RelayNamespace } from '../src/shared/cloud/relay'
import { SYNC_COLLECTIONS } from '../src/shared/cloud/sync'
import { TEAM_PRESET_ROLES, type TeamAccess } from '../src/shared/cloud/team'
import { PROFIT_STRIPPED, SHOP_SCOPED } from '../src/shared/cloud/teamScope'
import { checkIpc, checkRelay, checkSync, ipcRule, relayRule, relayKeyOfChannel, ruledChannels, ruledCollections, syncRule } from '../src/shared/cloud/teamRules'

const root = join(__dirname, '..')
const filesIn = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
  if (item.name === 'node_modules' || item.name === 'dist') return []
  const path = join(dir, item.name)
  return item.isDirectory() ? filesIn(path) : /\.ts$/.test(item.name) ? [path] : []
})

/** 从源码找出注册的通道。写成模板字符串的，找出包着它的那个小函数，再看都用哪些名字调用过它 */
function scan(files: string[]) {
  const channels = new Set<string>()
  const used = new Set<string>()
  const unclear: string[] = []
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    if (!/\.handle(Once)?\s*\(|ipcMain|registerRelayHandler|ipcRenderer/.test(text)) continue
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const calls: ts.CallExpression[] = []
    const collect = (node: ts.Node) => { if (ts.isCallExpression(node)) calls.push(node); ts.forEachChild(node, collect) }
    collect(source)
    for (const call of calls) {
      const target = call.expression
      const receiver = ts.isPropertyAccessExpression(target) ? target.expression.getText() : ''
      const name = ts.isPropertyAccessExpression(target) ? target.name.text : target.getText()
      const first = call.arguments[0]
      if (!first) continue
      if (receiver.endsWith('ipcRenderer') && /^(invoke|send|sendSync)$/.test(name)) {
        if (ts.isStringLiteralLike(first)) used.add(first.text)
        continue
      }
      if (receiver.endsWith('ipcRenderer')) continue
      const registers = name === 'registerRelayHandler' || (/ipc/i.test(receiver) && /^(handle|handleOnce|on|once)$/.test(name))
        || (/^handle(Once)?$/.test(name) && ts.isStringLiteralLike(first) && first.text.includes(':'))
      if (!registers) continue
      if (ts.isStringLiteralLike(first)) { channels.add(first.text); continue }
      const names = templateNames(first, calls)
      if (names.length) names.forEach((item) => channels.add(item))
      else unclear.push(`${file.slice(root.length + 1)}:${source.getLineAndCharacterOfPosition(call.getStart()).line + 1} ${first.getText()}`)
    }
  }
  return { channels, used, unclear }
}
function templateNames(first: ts.Expression, calls: ts.CallExpression[]): string[] {
  if (!ts.isTemplateExpression(first) || first.templateSpans.length !== 1) return []
  const span = first.templateSpans[0]!
  const variable = span.expression.getText()
  const fill = (values: ts.Expression[]) => (values.length && values.every(ts.isStringLiteralLike) ? values.map((item) => `${first.head.text}${(item as ts.StringLiteralLike).text}${span.literal.text}`) : [])
  for (let node: ts.Node = first; node; node = node.parent) {
    // for (const name of ['a', 'b'])
    if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer) && node.initializer.declarations[0]?.name.getText() === variable) {
      const values = ts.isAsExpression(node.expression) ? node.expression.expression : node.expression
      return ts.isArrayLiteralExpression(values) ? fill([...values.elements]) : []
    }
    // const on = (name, …) => ipcMain.handle(`x:${name}`, …)
    if (ts.isFunctionLike(node)) {
      const index = node.parameters.findIndex((item) => item.name.getText() === variable)
      if (index < 0) continue
      const label = ts.isVariableDeclaration(node.parent) ? node.parent.name.getText() : node.name?.getText()
      return label ? fill(calls.filter((call) => call.expression.getText() === label).map((call) => call.arguments[index]!)) : []
    }
  }
  return []
}

const role = (key: string, extra: Partial<TeamAccess> = {}): TeamAccess => {
  const preset = TEAM_PRESET_ROLES.find((item) => item.id === key)
  assert.ok(preset, `没有内置角色 ${key}`)
  return { memberId: key, name: preset.name, ownerId: 'owner', roleId: key, roleName: preset.name, manageMembers: preset.manageMembers, features: preset.features, switches: preset.switches, shops: null, dailyPoints: null, ...extra }
}

function main() {
  /* ---------- 1. 一个都不能漏 */
  const { channels, used, unclear } = scan([...filesIn(join(root, 'src/main')), ...filesIn(join(root, 'src/preload')), ...filesIn(join(root, 'services/cloud'))])
  assert.deepEqual(unclear, [], '这些通道名扫不出来，请改成直接写名字')
  assert.ok(channels.size > 950, `只扫到 ${channels.size} 个通道，扫描可能坏了`)
  assert.ok(channels.has('moving:takeOver') && channels.has('relayMedia:publish'))
  const ruled = new Set(ruledChannels())
  const missing = (names: Iterable<string>) => [...names].filter((name) => !ruled.has(name)).sort()
  assert.deepEqual(missing(channels), [], '这些电脑端通道没在 teamRules.ts 登记')
  used.delete('plugin:livePhoto:sendItemsToFeishu') // preload 里剩下的旧方法，电脑端没有对应的处理，本来就用不了
  assert.deepEqual(missing(used), [], '页面会调用、但没在 teamRules.ts 登记的通道')

  const relay = Object.entries(RELAY_MODULES).flatMap(([ns, mod]) => {
    const { channel, only } = mod as { channel: string; only?: readonly string[] }
    const names = only ?? [...channels].filter((name) => name.startsWith(channel)).map((name) => name.slice(channel.length))
    return names.filter((method) => relayAllows(ns, method)).map((method) => ({ ns, method, channel: relayChannel(ns as RelayNamespace, method) }))
  })
  assert.ok(relay.length > 300, `只找到 ${relay.length} 个代办方法`)
  assert.deepEqual(missing(relay.map((item) => item.channel)), [], '这些代办方法没登记')
  // 同一条规则，不写两遍
  for (const { ns, method, channel } of relay) assert.deepEqual(relayRule(ns, method), ipcRule(channel), `${ns}.${method}`)

  const known = new Set([...channels, ...relay.map((item) => item.channel)])
  assert.deepEqual([...ruled].filter((name) => !known.has(name)), [], '规则表里这些名字源码里没有（写错或已删）')

  const collections = [...Object.values<string>(SYNC_COLLECTIONS), 'desktop-duty']
  assert.deepEqual(collections.filter((name) => !ruledCollections().includes(name)), [], '这些同步集合没登记')
  assert.deepEqual(ruledCollections().filter((name) => !collections.includes(name)), [], '规则表里这些集合源码里没有')

  /* ---------- 2. 规则自己要说得通 */
  for (const channel of ruled) {
    const rule = ipcRule(channel)
    if (!rule || rule.owner || rule.self) continue
    assert.ok(rule.features?.length || rule.switches?.length, `${channel} 没写要什么权限，谁都用不了`)
    if (rule.switches?.some((item) => ['publishOut', 'contactCreators', 'editAds', 'editShopProducts', 'exportDelete'].includes(item))) assert.ok(rule.log, `${channel} 要留操作记录`)
  }

  /* ---------- 3. 没登记的、绕路的都拒绝；店主不受影响 */
  const deputy = role('deputy')
  const refused = (access: TeamAccess, channel: string, ...args: unknown[]) => assert.equal(checkIpc(access, channel, args).ok, false, `${access.name} 不该能用 ${channel} ${JSON.stringify(args)}`)
  const allowed = (access: TeamAccess, channel: string, ...args: unknown[]) => assert.deepEqual(checkIpc(access, channel, args), { ok: true }, `${access.name} 应该能用 ${channel} ${JSON.stringify(args)}`)
  /** 只看功能和开关够不够（不管成本利润、店铺过滤接好没有） */
  const entitled = (access: TeamAccess, channel: string, ...args: unknown[]) => allowed({ ...access, switches: [...new Set([...access.switches, 'seeProfit' as const])] }, channel, ...args)
  for (const name of ['clone:brandNew', 'nothing', 'clone:constructor', '__proto__:x', 'clone:toString', '']) refused(deputy, name)
  assert.equal(checkRelay(deputy, 'constructor', 'x').ok, false)
  assert.equal(checkSync(deputy, 'constructor', 'read').ok, false)
  assert.deepEqual(syncRule('new-collection'), { read: null, write: null })
  for (const channel of ruled) assert.deepEqual(checkIpc(null, channel), { ok: true })
  assert.deepEqual(checkRelay(null, 'whatever', 'x'), { ok: true })
  assert.deepEqual(checkSync(null, 'whatever', 'write'), { ok: true })

  allowed(deputy, 'shell:openPath', 'D:\\out\\a.mp4')
  for (const path of ['C:\\Windows\\System32\\cmd.exe', '\\\\evil\\a.mp4', 'D:\\a.exe:b.mp4', 'C:\\data', '']) refused(deputy, 'shell:openPath', path)
  refused(deputy, 'fs:readFileAsBase64', { path: 'C:\\Users\\a\\credentials.json' })
  allowed(deputy, 'shell:openExternal', 'https://ads.tiktok.com/x')
  for (const url of ['file:///C:/a.exe', 'https://tiktok.com.evil.io/', 'https://eviltiktok.com/', 'https://a@tiktok.com/', 'ms-settings:']) refused(deputy, 'shell:openExternal', url)

  const editor = role('editor')
  const web = (method: string, path: string) => checkIpc(editor, 'webApi:request', [{ method, path }]).ok
  assert.equal(web('POST', '/plugins/video-batch-subtitle/jobs/j1/run'), true)
  assert.equal(web('GET', '/plugins/video-batch-subtitle/jobs'), true)
  for (const [method, path] of [['DELETE', '/plugins/video-batch-subtitle/jobs/j1'], ['POST', '/plugins/video-batch-subtitle/../clone/x'], ['POST', '/plugins/video-batch-subtitle/jobs/%2e%2e/run'], ['GET', '/settings']] as const) assert.equal(web(method, path), false, path)

  /* ---------- 4. 六个内置角色 */
  // 副管理员：日常都能做，登录、密钥、总开关、订单、搬家不行
  for (const channel of ['clone:setModelCredentials', 'clone:getModelCredentials', 'plugin:tiktokGmvMax:connect', 'plugin:tiktokCreatorHub:importCookies', 'plugin:museCreative:importCookies', 'plugin:tiktokPublisher:saveCredential',
    'contentHub:saveAutomationSettings', 'contentHub:aiManagerSaveSettings', 'contentHub:autopilotSaveSettings', 'productLaunch:setPublishPaused', 'plugin:tiktokCreatorHub:saveSamplesRules', 'cloud:createOrder', 'moving:startPack', 'chatApproval:connect', 'storage:cleanup', 'agentOs:sendMessage', 'app:getWebApiInfo']) refused(deputy, channel)
  // 投放规则页面整份提交：自动执行的字段由 runScoped 去掉（team-scope-audit 里真的存一遍），只看部分店铺的不能存
  allowed(deputy, 'plugin:tiktokGmvMax:savePolicy', { campaignId: '1', automationEnabled: true })
  refused(role('deputy', { shops: [{ key: 's1', name: '一店' }] }), 'plugin:tiktokGmvMax:savePolicy', { campaignId: '1' })
  refused(role('deputy', { switches: ['seeProfit'] }), 'plugin:tiktokGmvMax:savePolicy', { campaignId: '1' })
  for (const channel of ['plugin:tiktokPublisher:submit', 'plugin:tiktokGmvMax:approve', 'plugin:tiktokCreatorHub:outreachCreate', 'storeEdits:changeSkus', 'contentHub:aiManagerApproveAll', 'products:remove']) allowed(deputy, channel)

  // 运营：能发布、改商品，不能改广告、不能私信达人、不能批 AI 店长
  const operator = role('operator')
  for (const channel of ['plugin:tiktokPublisher:submit', 'storeEdits:changeTitles', 'viralShoot:create', 'products:upsert', 'productLaunch:publishNow']) allowed(operator, channel)
  for (const channel of ['plugin:tiktokGmvMax:approve', 'plugin:tiktokGmvMax:applyManualChange', 'plugin:tiktokGmvMax:setEmergencyStop', 'plugin:tiktokCreatorHub:outreachCreate', 'contentHub:aiManagerApprove', 'assetLibrary:purgeTrash']) refused(operator, channel)
  if (!PROFIT_STRIPPED.has('productCodes.stats')) refused(operator, 'productCodes:stats')

  // 剪辑：做片子，不能发布、不能删、不能碰商品
  for (const channel of ['viralShoot:create', 'clone:exportFinalVideos', 'mixStudio:enqueue', 'plugin:livePhoto:createHitVideos']) allowed(editor, channel)
  for (const channel of ['plugin:tiktokPublisher:submit', 'plugin:tiktokPublisher:submitRelease', 'plugin:tiktokPublisher:createDrafts', 'mixStudio:sendToPublish', 'assetLibrary:remove', 'storeEdits:changeSkus', 'plugin:tiktokGmvMax:approve', 'contentHub:decideReview']) refused(editor, channel)
  assert.equal(ipcRule('plugin:tiktokPublisher:submit')?.requestable, true)
  allowed(editor, 'productLaunch:create', { items: [], publishMode: 'draft' })
  refused(editor, 'productLaunch:create', { items: [], publishMode: 'auto' })
  refused(editor, 'productLaunch:create', { items: [], targets: { VN: { shopKey: 's1', accounts: [] } } })
  for (const method of ['retry', 'skip', 'setPaused', 'remove', 'pick']) refused(editor, `productLaunch:${method}`, { id: '1', stage: 'images' })
  const editorWithDrafts = role('editor', { features: { ...editor.features, publish: 'edit' } })
  allowed(editorWithDrafts, 'plugin:tiktokPublisher:updateTask', 't1', { caption: 'x' })
  refused(editorWithDrafts, 'plugin:tiktokPublisher:updateTask', 't1', { state: 'published' })

  // 投手：改广告，不能改商品、不能发布
  const advertiser = role('advertiser')
  for (const channel of ['plugin:tiktokGmvMax:approve', 'plugin:tiktokGmvMax:rollback', 'plugin:tiktokGmvMax:applyManualChange', 'plugin:tiktokGmvMax:getDashboard', 'plugin:tiktokGmvMax:saveProductCost']) allowed(advertiser, channel)
  for (const channel of ['storeEdits:changeSkus', 'storeEdits:setShelf', 'listingDrafts:publish', 'plugin:tiktokPublisher:submit', 'plugin:tiktokGmvMax:connect', 'viralShoot:create', 'plugin:tiktokGmvMax:exportProductCosts']) refused(advertiser, channel)

  // 达人客服：发私信、批样品，不能改广告；没有「花点数」就不能用 AI 代写
  const care = role('creatorCare')
  for (const channel of ['plugin:tiktokCreatorHub:inboxSend', 'plugin:tiktokCreatorHub:outreachCreate', 'plugin:tiktokCreatorHub:inboxList']) allowed(care, channel)
  entitled(care, 'plugin:tiktokCreatorHub:samplesStart')
  for (const channel of ['plugin:tiktokCreatorHub:inboxSuggest', 'plugin:tiktokCreatorHub:saveCost', 'plugin:tiktokCreatorHub:openBackend', 'plugin:tiktokGmvMax:approve', 'viralShoot:list', 'plugin:tiktokPublisher:submit']) refused(care, channel)

  // 财务：只看和导出
  const finance = role('finance')
  for (const channel of ['plugin:sellerInventory:getRealProfit', 'plugin:tiktokGmvMax:exportProductCosts', 'plugin:tiktokGmvMax:getDashboard', 'storeEdits:exportSheet', 'productCodes:export']) allowed(finance, channel)
  const canWrite = [...ruled].filter((channel) => ipcRule(channel)?.level === 'edit' && checkIpc(finance, channel).ok)
  assert.deepEqual(canWrite, [], '财务应该只读')

  // 限定店铺的成员：没接好过滤的都拒绝
  if (!SHOP_SCOPED.has('storeEdits.records')) refused(role('deputy', { shops: [{ key: 's1', name: '一店' }] }), 'storeEdits:records')
  allowed(role('deputy', { shops: [{ key: 's1', name: '一店' }] }), 'viralShoot:list')

  // 店铺过滤、去利润：能代办的通道用「命名空间.方法」登记一次，两边都算；不能代办的才用 ipc:通道
  for (const { ns, method, channel } of relay) assert.deepEqual(relayKeyOfChannel(channel), { ns, method }, channel)
  for (const channel of ['plugin:tiktokGmvMax:connect', 'moving:startPack', 'nothing', '', 'storeEdits:']) {
    const key = relayKeyOfChannel(channel)
    assert.ok(!key || relayAllows(key.ns, key.method), channel)
  }
  for (const channel of ['moving:startPack', 'nothing', '', 'storeEdits:']) assert.equal(relayKeyOfChannel(channel), null)
  const oneShop = role('deputy', { shops: [{ key: 's1', name: '一店' }] })
  const noProfit = role('deputy', { switches: deputy.switches.filter((item) => item !== 'seeProfit') })
  const withKey = (set: ReadonlySet<string>, key: string, run: () => void) => {
    const had = set.has(key)
    ;(set as Set<string>).add(key)
    try { run() } finally { if (!had) (set as Set<string>).delete(key) }
  }
  withKey(SHOP_SCOPED, 'storeEdits.records', () => {
    allowed(oneShop, 'storeEdits:records')
    assert.equal(checkRelay(oneShop, 'storeEdits', 'records').ok, true)
  })
  withKey(PROFIT_STRIPPED, 'productCodes.stats', () => withKey(SHOP_SCOPED, 'productCodes.stats', () => allowed(noProfit, 'productCodes:stats')))
  const desktopOnly = [...ruled].find((channel) => ipcRule(channel)?.shopData && !relayKeyOfChannel(channel) && checkIpc(deputy, channel).ok)
  if (desktopOnly) withKey(SHOP_SCOPED, `ipc:${desktopOnly}`, () => allowed(oneShop, desktopOnly))

  /* ---------- 5. 同步 */
  const write = (access: TeamAccess, collection: string, change?: { deleted?: boolean; data?: unknown }) => checkSync(access, collection, 'write', change).ok
  for (const name of ['business-digest', 'gmv-digest', 'ai-manager-digest', 'ai-manager-alarm', 'desktop-status', 'desktop-duty', 'pr-status']) assert.equal(write(deputy, name), false, `${name} 只能店主电脑写`)
  assert.equal(checkSync(deputy, 'ai-manager-digest', 'read').ok, false, '摘要里可能有飞书密钥')
  assert.equal(checkSync(care, 'desktop-status', 'read').ok, true)
  assert.equal(write(advertiser, 'gmv-decisions'), true)
  assert.equal(write(operator, 'gmv-decisions'), false)
  assert.equal(write(editor, 'mix-orders'), true)
  assert.equal(write({ ...editor, dailyPoints: 50 }, 'mix-orders'), false, '花的点数算店主，有每天上限的不能写')
  assert.equal(write(advertiser, 'mix-orders'), false)
  assert.equal(write(editor, 'assets', { data: {} }), true)
  assert.equal(write(editor, 'assets', { deleted: true }), false)
  assert.equal(write(deputy, 'ai-manager-decisions'), false, '不知道是什么命令就拒绝')
  assert.equal(write(deputy, 'ai-manager-decisions', { data: { kind: 'approve' } }), true)
  assert.equal(write(deputy, 'ai-manager-decisions', { data: { kind: 'saveSettings' } }), false)
  assert.equal(write(role('deputy', { switches: ['approve'] }), 'ai-manager-decisions', { data: { kind: 'approve' } }), false)

  console.log(`team-rules smoke ok：${channels.size} 个通道、${relay.length} 个代办方法、${collections.length} 个同步集合都登记了`)
}
main()
