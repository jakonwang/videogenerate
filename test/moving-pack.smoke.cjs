/** 搬家：打包 → 恢复到别的位置；断了接着做、坏文件、不可信的包、原来的数据留着 */
require('tsx/cjs')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join } = require('node:path')
const Database = require('better-sqlite3')
const { packData, planPack } = require('../src/main/modules/moving/pack.ts')
const { clearRestoreMark, readPackage, restoreData } = require('../src/main/modules/moving/restore.ts')

const platform = process.platform
const manifestOf = (dataDir, createdAt = 1) => ({ lineage: 'line-1', appVersion: '5.0.282', platform, fromName: '旧电脑', dataDir, createdAt })
const never = () => new AbortController().signal

if (process.argv[2] === 'restore-child') {
  const [source, target] = process.argv.slice(3)
  restoreData({ source, target, platform, signal: never(), onProgress: (p) => fs.writeSync(1, `${p.phase}\n`) }).then(() => process.exit(0), (error) => { console.error(error.message); process.exit(1) })
} else {
  main().then(() => console.log('moving-pack ok'), (error) => { console.error(error); process.exit(1) })
}

async function main() {
  const root = fs.mkdtempSync(join(tmpdir(), 'moving-'))
  const old = join(root, '旧 电脑', '.videogenerate')
  const put = (rel, content, dir = old) => { fs.mkdirSync(dirname(join(dir, rel)), { recursive: true }); fs.writeFileSync(join(dir, rel), content) }
  const read = (dir, rel) => fs.readFileSync(join(dir, rel), 'utf8')
  const json = (dir, rel) => JSON.parse(read(dir, rel))

  /* 造一份数据 */
  const SECRET = 'sk-THIS-MUST-NOT-LEAVE'
  for (let i = 0; i < 60; i += 1) put(`photo-shots/${i % 5}/图 ${i}.jpg`, Buffer.alloc(3000 + i * 50, i))
  put('photo-shots/empty.txt', '')
  put('photo-shots/big.mp4', Buffer.alloc(5 * 1024 * 1024, 7))
  const media = join(old, 'photo-shots', 'big.mp4')
  const stamped = fs.statSync(media).mtimeMs
  put('db/cloud-sync.json', JSON.stringify({ files: { [media]: { mtimeMs: stamped, key: `${media}|${stamped}` } } }))
  put('db/cloud-sync.json.bak', JSON.stringify({ path: media }))
  const settings = { encryptedCredentials: SECRET, plaintextCredentials: { grsaiApiKey: SECRET, keyframeModel: 'model-1', replicateApiToken: SECRET, qiniuSecretKey: SECRET, xibapiHub: { apiKey: SECRET, baseUrl: 'https://x' } }, runtimeOptions: { storyboardFrameConcurrency: 3 } }
  put('db/clone-settings.json', JSON.stringify(settings))
  put('db/clone-settings.json.bak', JSON.stringify(settings))
  put('db/geelark-publisher.json', JSON.stringify({ configs: [{ config: { baseUrl: 'https://g', accessToken: SECRET, appSecret: SECRET } }] }))
  put('db/content-hub-settings.json', JSON.stringify({ feishu: { enabled: true, webhookUrl: SECRET, secret: SECRET } }))
  put('db/web-platform.json', JSON.stringify({ users: [{ id: 'u' }], sessions: [{ token: SECRET }] }))
  const excluded = ['cache/a.jpg', 'tmp/a', 'crashDumps/a', 'diagnostics/a.json', 'batch-subtitle-preview/a', 'own-ai/codex/a.json', 'own-ai/codex-home/auth.json', 'db/x.log', 'photo-shots/run.EXE', 'fonts/a.lnk', 'fonts/b.dll', 'fonts/c.ps1', 'fonts/d.vbs']
  for (const rel of excluded) put(rel, SECRET)
  put('product/cache/keep.jpg', 'keep')
  fs.symlinkSync(join(old, 'photo-shots'), join(old, 'linked'), 'junction')

  // 开着不关：数据还在 -wal 里
  const live = new Database(join(old, 'db', 'live-photo.sqlite'))
  live.pragma('journal_mode = WAL')
  live.pragma('wal_autocheckpoint = 0')
  live.exec('CREATE TABLE items (path TEXT PRIMARY KEY, payload TEXT)')
  for (let i = 0; i < 500; i += 1) live.prepare('INSERT INTO items VALUES (?, ?)').run(`${media}#${i}`, JSON.stringify({ media }))
  const clone = new Database(join(old, 'db', 'clone-projects.sqlite'))
  clone.pragma('journal_mode = WAL')
  clone.exec('CREATE TABLE clone_settings (id INTEGER PRIMARY KEY, updated_at INTEGER, payload TEXT); CREATE TABLE clone_projects (id TEXT PRIMARY KEY, payload TEXT)')
  clone.prepare('INSERT INTO clone_settings VALUES (1, 1, ?)').run(JSON.stringify(settings))
  clone.prepare('INSERT INTO clone_projects VALUES (?, ?)').run('p', JSON.stringify({ media }))
  const web = new Database(join(old, 'db', 'web-platform.sqlite'))
  web.exec('CREATE TABLE sessions (token TEXT PRIMARY KEY, payload TEXT); CREATE TABLE users (id TEXT)')
  web.prepare('INSERT INTO sessions VALUES (?, ?)').run(SECRET, SECRET)
  assert.ok(fs.statSync(join(old, 'db', 'live-photo.sqlite-wal')).size > 10000)

  const dest = join(root, '硬盘', 'KLIPMILL搬家-2026-12-24')
  const listed = () => fs.readFileSync(join(dest, 'files.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  const pack = (extra = {}) => packData({ dataDir: old, dest, manifest: manifestOf(old), prefs: { theme: 'dark', last: media }, signal: never(), ...extra })

  /* 打到一半停下，再接着打 */
  await assert.rejects(packData({ dataDir: old, dest: join(old, 'x'), manifest: manifestOf(old), signal: never() }), /不能放在/)
  const stop = new AbortController()
  await assert.rejects(pack({ signal: stop.signal, onProgress: (p) => { if (p.phase === 'copy' && p.doneBytes >= 0) setTimeout(() => stop.abort(), 15) } }))
  assert.ok(!fs.existsSync(join(dest, 'klipmill-move.json')))
  await assert.rejects(readPackage(dest, platform), /还没打完/)
  await assert.rejects(readPackage(dirname(dest), platform), /还没打完/)
  fs.appendFileSync(join(dest, 'files.jsonl'), '{"rel":"photo-sho')
  const plan = await planPack({ dataDir: old })
  const phases = new Set()
  const manifest = await pack({ onProgress: (p) => { phases.add(p.phase); assert.ok(p.doneBytes <= p.totalBytes) } })
  assert.deepEqual([...phases], ['scan', 'copy', 'finish'])
  assert.equal(manifest.files, listed().length)
  assert.equal(plan.files, manifest.files + 1) // 只少了 clone-projects.sqlite-wal（并进主文件了）

  /* 再打一次：没变的不重拷，源里删掉的不再带 */
  const kept = join(dest, 'data', 'photo-shots', 'big.mp4')
  const inode = fs.statSync(kept, { bigint: true }).ino
  fs.rmSync(join(old, 'photo-shots', '0', '图 0.jpg'))
  put('photo-shots/1/图 1.jpg', 'changed')
  await pack()
  assert.equal(fs.statSync(kept, { bigint: true }).ino, inode)
  assert.ok(!listed().some((file) => file.rel === 'photo-shots/0/图 0.jpg'))
  assert.ok(!fs.existsSync(join(dest, 'data', 'photo-shots', '0', '图 0.jpg')))

  /* 不该带的、密钥 */
  const rels = listed().map((file) => file.rel)
  for (const rel of [...excluded, 'db/live-photo.sqlite-shm']) assert.ok(!rels.includes(rel), rel)
  assert.ok(rels.includes('product/cache/keep.jpg') && rels.includes('db/live-photo.sqlite-wal') && !rels.some((rel) => rel.startsWith('linked')))
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) => (item.isDirectory() ? walk(join(dir, item.name)) : [join(dir, item.name)]))
  for (const file of walk(dest)) assert.ok(!fs.readFileSync(file).includes(SECRET), `密钥还在 ${file}`)
  assert.ok(read(old, 'db/clone-settings.json').includes(SECRET)) // 原来的不动

  /* 包的检查 */
  assert.equal((await readPackage(dirname(dest), platform)).source, dest)
  await assert.rejects(readPackage(dest, platform === 'win32' ? 'darwin' : 'win32'), /不能恢复到/)
  await assert.rejects(readPackage(old, platform), /没有搬家包/)
  await assert.rejects(readPackage(join(root, 'nowhere'), platform), /找不到/)
  const manifestPath = join(dest, 'klipmill-move.json')
  const goodManifest = fs.readFileSync(manifestPath)
  fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, version: 2 }))
  await assert.rejects(readPackage(dest, platform), /更新到最新版/)
  fs.writeFileSync(manifestPath, goodManifest)

  /* 恢复到已经有数据的位置：在每个阶段停下都能接着来 */
  const target = join(root, '新电脑', '.videogenerate')
  const restore = (extra = {}) => restoreData({ source: dirname(dest), target, platform, signal: never(), ...extra })
  put('db/mine.json', '"原来的"', target)
  for (const phase of ['scan', 'copy', 'rewrite']) {
    const abort = new AbortController()
    await assert.rejects(restore({ signal: abort.signal, onProgress: (p) => { if (p.phase === phase) abort.abort() } }), phase)
    assert.equal(read(target, 'db/mine.json'), '"原来的"')
  }
  // 上次留下的脏东西：旧 -wal、半个文件、坏掉的文件
  const staging = `${target}.incoming`
  put('db/clone-projects.sqlite-wal', 'stale wal', staging)
  put('db/extra.json', '{}', staging)
  put('photo-shots/big.mp4', Buffer.alloc(5 * 1024 * 1024, 9), staging)
  // 真的把进程杀掉
  for (const phase of ['copy', 'rewrite', 'rewrite']) {
    const child = spawn(process.execPath, [__filename, 'restore-child', dest, target], { env: process.env, stdio: ['ignore', 'pipe', 'inherit'] })
    child.stdout.on('data', (text) => { if (String(text).includes(phase)) child.kill('SIGKILL') })
    assert.notEqual(await new Promise((done) => child.on('close', done)), 0, `${phase} 没停在半路`)
    assert.equal(read(target, 'db/mine.json'), '"原来的"')
  }
  const done = await restore()

  const check = (result) => {
    assert.equal(read(result.keptOld, 'db/mine.json'), '"原来的"')
    assert.match(result.keptOld, /\.before-move-\d{8}-\d{6}$/)
    assert.ok(!fs.existsSync(staging) && !fs.existsSync(join(target, 'db', 'extra.json')) && !fs.existsSync(join(target, 'db', 'mine.json')))
    const moved = join(target, 'photo-shots', 'big.mp4')
    assert.ok(fs.readFileSync(moved).equals(fs.readFileSync(media)))
    assert.deepEqual(result.prefs, { theme: 'dark', last: moved })
    assert.equal(json(target, 'db/cloud-sync.json.bak').path, moved)
    // 按时间认文件的记录还对得上，不用全部重传
    const now = fs.statSync(moved).mtimeMs
    assert.ok(Math.abs(now - stamped) < 0.01)
    assert.deepEqual(json(target, 'db/cloud-sync.json').files, { [moved]: { mtimeMs: now, key: `${moved}|${now}` } })
    const db = new Database(join(target, 'db', 'live-photo.sqlite'))
    const rows = db.prepare('SELECT * FROM items').all()
    db.close()
    assert.equal(rows.length, 500)
    for (const row of rows) assert.ok(row.path.startsWith(`${moved}#`) && JSON.parse(row.payload).media === moved)
    const settingsNow = json(target, 'db/clone-settings.json')
    const cloneDb = new Database(join(target, 'db', 'clone-projects.sqlite'))
    for (const value of [settingsNow, JSON.parse(cloneDb.prepare('SELECT payload FROM clone_settings').get().payload)]) {
      assert.deepEqual(value, { plaintextCredentials: { grsaiApiKey: '', keyframeModel: 'model-1', replicateApiToken: '', qiniuSecretKey: '', xibapiHub: { apiKey: '', baseUrl: 'https://x' } }, runtimeOptions: { storyboardFrameConcurrency: 3 } })
    }
    cloneDb.close()
  }
  check(done)
  assert.deepEqual(await restore(), done) // 做完了再来一次：什么都不动

  // 换之前那一刻被关掉
  fs.renameSync(target, staging)
  fs.renameSync(done.keptOld, target)
  const again = await restore()
  check(again)
  // 两次改名中间被关掉，重开时还建了空架子
  fs.renameSync(target, staging)
  assert.deepEqual(await restore(), again)
  fs.renameSync(target, staging)
  put('db/skeleton.json', '{}', target)
  const third = await restore()
  assert.equal(third.keptOld, again.keptOld)
  check(third)
  // 记号清掉以后，同一个包可以真的再恢复一次
  await clearRestoreMark(target)
  put('db/after.json', '{}', target)
  const redo = await restore()
  assert.ok(fs.existsSync(join(redo.keptOld, 'db', 'after.json')) && !fs.existsSync(join(target, 'db', 'after.json')))

  /* 坏文件、不可信的包 */
  const fresh = join(root, '第三台', '.videogenerate')
  const bad = (pattern, message) => assert.rejects(restoreData({ source: dest, target: fresh, platform, signal: never() }), pattern, message)
  const picture = join(dest, 'data', 'photo-shots', '2', '图 2.jpg')
  const good = fs.readFileSync(picture)
  const broken = Buffer.from(good)
  broken[100] ^= 1
  fs.writeFileSync(picture, broken)
  await bad(/坏了：photo-shots\/2\/图 2\.jpg/)
  assert.ok(!fs.existsSync(fresh))
  fs.rmSync(picture)
  await bad(/少了文件：photo-shots\/2\/图 2\.jpg/)
  fs.writeFileSync(picture, good)
  const listPath = join(dest, 'files.jsonl')
  const goodList = fs.readFileSync(listPath, 'utf8')
  for (const rel of ['../evil.txt', 'a/../../evil.txt', '/evil.txt', 'C:/evil.txt', '..\\evil.txt', 'a.txt:evil', 'evil.exe', 'PHOTO-SHOTS/BIG.MP4']) {
    fs.writeFileSync(listPath, goodList.replace('photo-shots/2/图 2.jpg', JSON.stringify(rel).slice(1, -1)))
    await bad(/清单坏了/, rel)
  }
  fs.writeFileSync(listPath, goodList)
  const folder = join(dest, 'data', 'photo-shots')
  fs.renameSync(folder, join(root, 'elsewhere'))
  fs.symlinkSync(join(root, 'elsewhere'), folder, 'junction')
  await bad(/链接/)
  fs.unlinkSync(folder)
  fs.renameSync(join(root, 'elsewhere'), folder)
  await assert.rejects(restoreData({ source: dest, target: join(dest, 'x'), platform, signal: never() }), /不能放在搬家包里面/)
  await restoreData({ source: dest, target: fresh, platform, signal: never() })
  for (const db of [live, clone, web]) db.close()
  assert.ok(!fs.existsSync(join(root, 'evil.txt')))
}
