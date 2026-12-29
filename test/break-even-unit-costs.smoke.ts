/** 真实保本线和直播毛利用的进价：达人中心也填过的，按「谁最后改听谁」；投放和款号也一样。 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { costEditsVersion } from '../src/main/modules/money/unitCosts'

const dir = mkdtempSync(join(tmpdir(), 'break-even-cost-'))
const dataDir = join(dir, '.videogenerate')
mkdirSync(join(dataDir, 'db'), { recursive: true })
configureAppPathRuntime({ userDataDir: dir, dataDir })
const open = (name: string) => new DatabaseSync(join(dataDir, 'db', name))

const TODAY = '2026-12-30'
const shop = open('seller-inventory.sqlite')
shop.exec(`CREATE TABLE si_platform_skus (id TEXT, shop_key TEXT, sku_id TEXT, updated_at INTEGER, payload TEXT);
CREATE TABLE si_mappings (sku_key TEXT, code TEXT, updated_at INTEGER);
CREATE TABLE si_sku_settings (code TEXT, payload TEXT);
CREATE TABLE si_order_lines (shop_key TEXT, order_id TEXT, sku_id TEXT, seller_sku TEXT, date TEXT, quantity INTEGER, amount REAL, status INTEGER, payload TEXT);
CREATE TABLE si_settlements (id TEXT, shop_key TEXT, status TEXT, placed_date TEXT, settled_at INTEGER, payload TEXT);
CREATE TABLE si_ad_links (shop_key TEXT, payload TEXT)`)
const hub = open('tiktok-creator-hub.sqlite')
hub.exec(`CREATE TABLE ch_shops (id TEXT, shop_id TEXT, updated_at INTEGER, payload TEXT);
CREATE TABLE ch_product_costs (id TEXT, shop_id TEXT, product_id TEXT, updated_at INTEGER, payload TEXT);
CREATE TABLE ch_orders (shop_id TEXT, created_at INTEGER, payload TEXT)`)
hub.prepare('INSERT INTO ch_shops VALUES (?,?,?,?)').run('s', 'ST', 1, '{}')
const ads = open('tiktok-gmv-max.sqlite')
ads.exec(`CREATE TABLE gmv_product_costs (id TEXT, store_id TEXT, product_id TEXT, updated_at INTEGER, payload TEXT);
CREATE TABLE gmv_store_costs (id TEXT, store_id TEXT, updated_at INTEGER, payload TEXT);
CREATE TABLE gmv_bindings (payload TEXT); CREATE TABLE gmv_metrics (stat_date TEXT, synced_at INTEGER, payload TEXT)`)

// 四款：p1 只在投放填 · p2 只按款号填 · p3 投放旧、款号新 · p4 哪里都没填。每款 12 单，卖 100，结算 80
const PRODUCTS = ['p1', 'p2', 'p3', 'p4']
for (const id of PRODUCTS) {
  shop.prepare('INSERT INTO si_platform_skus VALUES (?,?,?,?,?)').run(`s:k-${id}`, 's', `k-${id}`, 1, JSON.stringify({ productId: id, skuName: '', sellerSku: `C-${id}`, productName: id, stockAvailable: 9 }))
  for (let index = 0; index < 12; index += 1) {
    shop.prepare('INSERT INTO si_order_lines VALUES (?,?,?,?,?,?,?,?,?)').run('s', `${id}-${index}`, `k-${id}`, `C-${id}`, '2026-12-05', 1, 100, 122, JSON.stringify({ skuName: '' }))
    shop.prepare('INSERT INTO si_settlements VALUES (?,?,?,?,?,?)').run(`${id}-${index}`, 's', 'settled', '2026-12-05', 1, JSON.stringify({ orderId: `${id}-${index}`, tradeType: 1, settlement: 80 }))
  }
}
const skuCost = (code: string, cost: number, at: number) => shop.prepare('INSERT INTO si_sku_settings VALUES (?,?)').run(code, JSON.stringify({ code, cost, updatedAt: at }))
skuCost('C-P2', 20, 5); skuCost('C-P3', 50, 9)
const productCosts = [{ productId: 'p1', purchaseCost: '30', updatedAt: 3 }, { productId: 'p3', purchaseCost: '40', updatedAt: 3 }].map((item) => ({ id: item.productId, storeId: 'ST', firstMileCost: '', ...item })) as never[]
for (const item of productCosts as Array<{ id: string; productId: string; updatedAt: number }>) ads.prepare('INSERT INTO gmv_product_costs VALUES (?,?,?,?,?)').run(item.id, 'ST', item.productId, item.updatedAt, JSON.stringify(item))
const creatorCost = (productId: string, unitCost: number, at: number) => {
  hub.prepare('DELETE FROM ch_product_costs WHERE product_id = ?').run(productId)
  hub.prepare('INSERT INTO ch_product_costs VALUES (?,?,?,?,?)').run(`s:${productId}:*`, 's', productId, at, JSON.stringify({ id: `s:${productId}:*`, shopId: 's', productId, unitCost, shippingCost: 0, updatedAt: at }))
}

async function main() {
  // BREAK_EVEN_MODULE：拿别的版本跑同一批数对照
  const { loadBreakEvenBook } = await import(process.env.BREAK_EVEN_MODULE || '../src/main/modules/tiktok-gmv-max/settlementBreakEven') as typeof import('../src/main/modules/tiktok-gmv-max/settlementBreakEven')
  const margins = () => { const book = loadBreakEvenBook({ today: TODAY, productCosts, storeCosts: [] }).margins; return Object.fromEntries(PRODUCTS.map((id) => [id, book.get(id)?.margin === null ? null : Number(book.get(id)?.margin?.toFixed(6))])) }

  const before = { p1: 0.5, p2: 0.6, p3: 0.3, p4: null }
  assert.deepEqual(margins(), before, '投放旧、款号新：听款号的')
  if (process.env.BREAK_EVEN_MODULE) return

  const version = costEditsVersion()
  creatorCost('p4', 0, 99)
  assert.deepEqual(margins(), before, '填 0 当没填')
  creatorCost('p4', 25, 4)
  assert.deepEqual(margins(), { ...before, p4: 0.55 }, '只在达人中心填过的，也算得出了')
  assert.notEqual(costEditsVersion(), version, '那边改过进价，存着的保本线要重算')
  creatorCost('p1', 35, 2)
  assert.equal(margins().p1, 0.5, '投放后改的：听投放的')
  creatorCost('p1', 35, 8)
  assert.equal(margins().p1, 0.45, '达人中心后改的：听达人中心的')
  creatorCost('p3', 45, 8)
  assert.equal(margins().p3, 0.3, '三处都填过：款号最后改，听款号的')

  const again = costEditsVersion()
  assert.equal(costEditsVersion(), again, '没改过就不用重算')
  shop.prepare("UPDATE si_sku_settings SET payload = json_set(payload, '$.leadDays', 3) WHERE code = 'C-P2'").run()
  assert.equal(costEditsVersion(), again, '只改补货天数不算改进价')
  shop.prepare("UPDATE si_sku_settings SET payload = json_set(payload, '$.cost', 21) WHERE code = 'C-P2'").run()
  assert.notEqual(costEditsVersion(), again)
}
main().then(() => {
  for (const db of [shop, hub, ads]) db.close()
  try { rmSync(dir, { recursive: true, force: true }) } catch { /* Windows 上偶尔还占着 */ }
  console.log('break-even unit costs smoke ok')
}, (error) => { console.error(error); process.exit(1) })
