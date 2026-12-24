/** 搬家：数据里的文件位置改成新电脑上的，各种写法都要认、改完写法不变 */
require('tsx/cjs')
const assert = require('node:assert/strict')
const Database = require('better-sqlite3')
const { createPathRewrite, rewriteSqlite } = require('../src/main/modules/moving/rewritePaths.ts')

const from = 'E:\\Video 生成\\userData\\.videogenerate'
const to = 'D:\\搬家 数据\\.videogenerate'
const rewrite = createPathRewrite(from, to)
const json = JSON.stringify
const both = (wrap) => assert.equal(rewrite(wrap(from)), wrap(to), wrap(from))

both((dir) => dir)
both((dir) => `${dir}\\db\\a.json`)
both((dir) => json({ path: `${dir}\\a.jpg`, log: `第一行\n${dir}\\b.jpg 完成` }))
both((dir) => json({ payload: json({ path: `${dir}\\a.jpg` }) }))
both((dir) => json(json(json(`${dir}\\a.jpg`))))
both((dir) => `${dir.replace(/\\/g, '/')}/a.jpg`)
both((dir) => `vg://file?path=${encodeURIComponent(`${dir}\\图 1.jpg`)}&w=1`)
both((dir) => `vg://file?path=${encodeURIComponent(`${dir}/a.jpg`)}`)
both((dir) => encodeURI(`file:///${dir.replace(/\\/g, '/')}/a.jpg`))
both((dir) => `${dir}\\a.jpg;${dir}\\b.jpg`)
assert.equal(rewrite('e%3a%5cvideo%20%e7%94%9f%e6%88%90%5cuserdata%5c.videogenerate%5cx'), 'd%3a%5c%e6%90%ac%e5%ae%b6%20%e6%95%b0%e6%8d%ae%5c.videogenerate%5cx')
// 当编号用的小写路径，改完还是小写；只是大小写不同的用新位置的写法
assert.equal(rewrite('e:/video 生成/userdata/.videogenerate/a.mp4'), 'd:/搬家 数据/.videogenerate/a.mp4')
assert.equal(rewrite('e:\\VIDEO 生成\\UserData\\.videogenerate\\a'), `${to}\\a`)
for (const other of ['2\\a.jpg', '-old\\a', '.before-move-1\\a', '旧\\a', '%32']) assert.equal(rewrite(from + other), from + other)
assert.equal(rewrite('E:\\Video 生成\\userData\\other'), 'E:\\Video 生成\\userData\\other')
// 新位置在旧位置里面，只改一遍
assert.equal(createPathRewrite('E:\\a', 'E:\\a\\b')('E:\\a\\x'), 'E:\\a\\b\\x')
// $& 之类不能被当成替换符号
assert.equal(createPathRewrite('E:\\data', 'E:\\$&$1')('E:\\data\\x'), 'E:\\$&$1\\x')
// 网络位置、Mac
assert.equal(createPathRewrite('\\\\nas\\share\\d', 'E:\\d')(json('\\\\nas\\share\\d\\x')), json('E:\\d\\x'))
assert.equal(createPathRewrite('E:\\d', '\\\\nas\\share\\d')(json('E:\\d\\x')), json('\\\\nas\\share\\d\\x'))
const mac = createPathRewrite('/Users/a b/.videogenerate', '/Users/c/.videogenerate')
assert.equal(mac('"/Users/a b/.videogenerate/x" file:///Users/a%20b/.videogenerate/x /mnt/Users/a b/.videogenerate/x path=%2FUsers%2Fa%20b%2F.videogenerate%2Fx'),
  '"/Users/c/.videogenerate/x" file:///Users/c/.videogenerate/x /mnt/Users/a b/.videogenerate/x path=%2FUsers%2Fc%2F.videogenerate%2Fx')

async function sqlite() {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE plain (id INTEGER PRIMARY KEY, path TEXT UNIQUE, payload TEXT, n INTEGER, raw BLOB);
    CREATE TABLE keyed (path TEXT PRIMARY KEY, note TEXT);
    CREATE TABLE pair (path TEXT, k INTEGER, v TEXT, PRIMARY KEY (path, k)) WITHOUT ROWID;
    CREATE TABLE "odd ""name" ("a b" TEXT);
    CREATE TABLE child (path TEXT REFERENCES keyed(path));`)
  const big = 9007199254740993n
  const insert = db.prepare('INSERT INTO plain VALUES (?, ?, ?, ?, ?)')
  for (let i = -3; i < 320; i += 1) insert.run(i, `${from}\\${i}.jpg`, json({ p: `${from}\\${i}.jpg` }), big, Buffer.from(from))
  db.prepare('INSERT INTO keyed VALUES (?, ?)').run(`${from}\\k`, null)
  // 只差大小写的两行改完会撞：不能报错，也不能丢
  db.prepare('INSERT INTO keyed VALUES (?, ?)').run(`${from.replace('userData', 'USERDATA')}\\k`, 'twin')
  db.prepare('INSERT INTO child VALUES (?)').run(`${from}\\k`)
  db.prepare('INSERT INTO pair VALUES (?, 1, ?)').run(`${from}\\p`, `${from}\\v`)
  db.prepare('INSERT INTO pair VALUES (?, 2, ?)').run('no', 'untouched')
  db.prepare('INSERT INTO "odd ""name" VALUES (?)').run(from)
  await rewriteSqlite(db, rewrite, async () => {})
  const rows = db.prepare('SELECT * FROM plain ORDER BY id').safeIntegers().all()
  assert.equal(rows.length, 323)
  for (const row of rows) {
    assert.equal(row.path, `${to}\\${row.id}.jpg`)
    assert.equal(JSON.parse(row.payload).p, row.path)
    assert.equal(row.n, big)
    assert.equal(row.raw.toString(), from)
  }
  assert.equal(db.prepare('SELECT count(*) n FROM keyed').get().n, 2)
  assert.equal(db.prepare('SELECT count(*) n FROM keyed WHERE path = ?').get(`${to}\\k`).n, 1)
  assert.equal(db.prepare('SELECT path FROM child').get().path, `${to}\\k`)
  assert.deepEqual(db.prepare('SELECT * FROM pair ORDER BY k').all(), [{ path: `${to}\\p`, k: 1, v: `${to}\\v` }, { path: 'no', k: 2, v: 'untouched' }])
  assert.equal(db.prepare('SELECT "a b" v FROM "odd ""name"').get().v, to)

  // 一行的新编号正好是另一行的旧编号
  const chain = new Database(':memory:')
  chain.exec('CREATE TABLE t (p TEXT PRIMARY KEY)')
  for (const p of ['E:\\a\\x', 'E:\\a\\b\\x']) chain.prepare('INSERT INTO t VALUES (?)').run(p)
  await rewriteSqlite(chain, createPathRewrite('E:\\a', 'E:\\a\\b'), async () => {})
  assert.deepEqual(chain.prepare('SELECT p FROM t ORDER BY p').pluck().all(), ['E:\\a\\b\\b\\x', 'E:\\a\\b\\x'])
}

sqlite().then(() => console.log('moving-rewrite ok'), (error) => { console.error(error); process.exit(1) })
