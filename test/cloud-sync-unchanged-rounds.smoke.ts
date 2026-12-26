/**
 * 云端同步每分钟一轮：没变化时不重读复刻项目正文；有变化时推送内容和「每次整库重读」完全一样。
 * 对照组就是原来的读法：listRawProjects / readDb / tiktokCreativeStudioRepo.list。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const parse = JSON.parse
let projectParses = 0
JSON.parse = ((text: string, reviver?: any) => {
  if (typeof text === 'string' && text.includes('"referenceVideoPath"')) projectParses += 1
  return parse(text, reviver)
}) as typeof JSON.parse
async function parsesDuring<T>(run: () => Promise<T>): Promise<[number, T]> {
  const before = projectParses
  const value = await run()
  return [projectParses - before, value]
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-sync-unchanged-'))
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  await mkdir(join(root, 'db'), { recursive: true })
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const { closeCloneSqlite, cloneSqlitePath, initializeCloneSqlite } = await import('../src/main/modules/clone/sqlite')
  const { syncCloneWorkspaces } = await import('../src/main/modules/cloud-sync/cloneBridge')
  type Store = import('../src/main/modules/cloud-sync/cloneBridge').CloneStore
  type Project = import('../src/main/modules/clone/types').CloneProject

  const newStore = {
    listProjects: (wanted) => cloneRepo.listProjectsForSync(wanted),
    getProject: (id) => cloneRepo.getProject(id),
    importProject: (project, expected) => cloneRepo.importSyncedProject(project, expected),
    removeProject: async (id) => void (await cloneRepo.removeProject(id)),
    summary: async () => ({ coverAssetPath: '', finalOutputPath: '' }),
    listGroups: () => cloneRepo.listProjectGroups(),
    createGroup: (name) => cloneRepo.createProjectGroup({ name }),
  } satisfies Store as Store
  const groupsFrom = (groups: any[]) => [...groups].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt)
  const oldStore: Store = {
    ...newStore,
    listProjects: async (wanted) =>
      (await cloneRepo.listRawProjects()).map((project) => {
        const head = { id: project.id, updatedAt: Number(project.updatedAt || 0) }
        return { ...head, project: wanted(head) ? project : null }
      }),
    listGroups: async () => groupsFrom((await cloneRepo.readDb()).projectGroups ?? []),
  }
  const ids = { productToCloud: (id: string) => `cloud-${id}`, productToLocal: () => undefined, modelToCloud: (id: string) => `cloud-${id}`, modelToLocal: () => undefined }

  /** 假的云端：记下推送内容（压缩包解开成 JSON），全部接受 */
  function cloud(userId: string) {
    const docs = new Map<string, any>()
    const pushed: any[] = []
    let inbox: any[] = []
    let seq = 0
    const client = {
      sync: {
        uploadFile: async (bytes: Buffer) => {
          const fileId = `f${(seq += 1)}`
          docs.set(fileId, parse(gunzipSync(bytes).toString('utf8')))
          return { fileId }
        },
        downloadFile: async (fileId: string) => ({ arrayBuffer: async () => docs.get(fileId) }),
        push: async (changes: any[]) => {
          for (const change of changes) pushed.push({ id: change.id, deleted: change.deleted, updatedAt: change.deleted ? 0 : change.updatedAt, data: change.data && { ...change.data, docFileId: '' }, doc: change.data && docs.get(change.data.docFileId) })
          return { applied: changes.map(({ id, updatedAt, deleted }) => ({ id, updatedAt, deleted })) }
        },
        pull: async () => {
          const changes = inbox
          inbox = []
          return { changes, cursor: 0, hasMore: false }
        },
      },
    }
    return {
      session: { client, userId, canWrite: true } as any,
      deliver: (changes: any[]) => { inbox = changes },
      docs,
      take: () => pushed.splice(0).sort((a, b) => a.id.localeCompare(b.id)),
    }
  }
  const statePath = join(root, 'db', 'cloud-sync-clone.json')
  const { readFile } = await import('node:fs/promises')
  const oldCloud = cloud('u')
  const newCloud = cloud('u')
  let oldState = ''
  let newState = ''
  /** 同一份库，新读法先推、老读法后推，各用各的同步进度；推出去的必须一字不差 */
  async function compare(label: string, expected: string[], maxParses?: number) {
    if (newState) await writeFile(statePath, newState)
    else await rm(statePath, { force: true })
    // 和真实一轮的顺序一样：先读模特库，再同步复刻项目
    const [parses] = await parsesDuring(async () => {
      await cloneRepo.listModelIdentityLibrary()
      await syncCloneWorkspaces(newCloud.session, { origin: 'desktop', store: newStore, ids })
    })
    newState = await readFile(statePath, 'utf8')
    if (oldState) await writeFile(statePath, oldState)
    else await rm(statePath, { force: true })
    await syncCloneWorkspaces(oldCloud.session, { origin: 'desktop', store: oldStore, ids })
    oldState = await readFile(statePath, 'utf8')
    const pushed = newCloud.take()
    assert.deepEqual(pushed, oldCloud.take(), `${label}: same payload as rereading everything`)
    assert.deepEqual(pushed.map((item) => (item.deleted ? `-${item.id}` : item.id)), [...expected].sort((a, b) => a.replace('-', '').localeCompare(b.replace('-', ''))), label)
    if (maxParses !== undefined) assert.ok(parses <= maxParses, `${label}: parsed ${parses} bodies, expected at most ${maxParses}`)
    // 推送间隔 15 秒的限制：测试里直接当作已经过了
    const skipWait = (text: string) => text.replace(/"pushedAt": ?\d+/g, '"pushedAt":1')
    newState = skipWait(newState)
    oldState = skipWait(oldState)
  }
  /** 云端来的改动只能应用一次：由新读法应用，两边从同一个进度接着比 */
  async function receive(label: string, changes: any[]) {
    await writeFile(statePath, newState)
    newCloud.deliver(changes)
    const result = await syncCloneWorkspaces(newCloud.session, { origin: 'desktop', store: newStore, ids })
    assert.equal(result.pulled, changes.length, label)
    assert.deepEqual(newCloud.take(), [], label)
    newState = oldState = await readFile(statePath, 'utf8')
  }
  const library = async () => [...((await cloneRepo.readDb()).modelIdentityLibrary ?? [])].sort((a, b) => b.updatedAt - a.updatedAt)
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

  // 准备：两个模特、一个分组、几个项目，其中一个老项目没有 runMode、一个是 40 天没动过的、一个是模特草稿
  await cloneRepo.upsertModelIdentity({ id: 'm1', name: 'A', status: 'done', imagePaths: [] } as never)
  await cloneRepo.upsertModelIdentity({ id: 'm2', name: 'B', status: 'done', imagePaths: [] } as never)
  const group = await cloneRepo.createProjectGroup({ name: '一组' })
  const make = async (title: string, patch: Partial<Project> = {}) => {
    const created = await cloneRepo.createProject({ locale: 'zh-CN', strength: 'structure', referenceVideoPath: '', referenceVideoName: '', title })
    await tick()
    return await cloneRepo.upsertProject({ ...created, ...patch })
  }
  const a = await make('a', { selectedModelIdentityId: 'm1', groupId: group.id })
  const b = await make('b')
  const c = await make('c')
  const scratch = await make('模特创建临时项目')
  const db = initializeCloneSqlite()
  const raw = (id: string) => parse((db.prepare('SELECT payload FROM clone_projects WHERE id = ?').get(id) as any).payload)
  const writeRaw = (id: string, body: any) => db.prepare('INSERT OR REPLACE INTO clone_projects (id, user_id, updated_at, created_at, payload) VALUES (?, NULL, ?, ?, ?)').run(id, body.updatedAt, body.createdAt, JSON.stringify(body))
  const legacy = { ...raw(b.id), id: 'legacy-auto', title: 'legacy', autoFlowStatus: { enabled: true } }
  delete legacy.runMode
  writeRaw('legacy-auto', legacy)
  writeRaw('stale', { ...raw(b.id), id: 'stale', title: 'stale', updatedAt: Date.now() - 40 * 86_400_000 })

  await compare('first round', [a.id, b.id, c.id, 'legacy-auto'])
  assert.equal(raw('legacy-auto').runMode, 'auto', 'runMode of a legacy project is still backfilled')
  await compare('settles', [])
  for (let round = 0; round < 3; round += 1) await compare('nothing changed', [], 0)

  // 模特库也不重读项目
  await library()
  const [libraryParses, cached] = await parsesDuring(() => cloneRepo.listModelIdentityLibrary())
  assert.equal(libraryParses, 0, 'model library read without touching projects')
  assert.deepEqual(cached, await library())
  cached[0]!.name = 'changed by a caller'
  assert.notEqual((await cloneRepo.listModelIdentityLibrary())[0]!.name, 'changed by a caller', 'callers cannot change what is remembered')

  await cloneRepo.upsertProject({ ...(await cloneRepo.getProject(a.id))!, title: 'a2' })
  await compare('one project edited', [a.id], 2)
  await compare('quiet again', [], 0)

  const d = await make('d')
  await compare('new project', [d.id], 2)

  await cloneRepo.removeProject(c.id)
  await compare('project deleted', [`-${c.id}`])
  await compare('quiet after delete', [], 0)

  // 内容变了但 updatedAt 没变的写法：分组改名、改模特、删模特。不单独触发推送，下次推送要带上新内容
  await cloneRepo.upsertProjectGroup({ ...group, name: '改名' })
  await compare('group renamed', [])
  await cloneRepo.upsertProject({ ...(await cloneRepo.getProject(a.id))!, title: 'a3' })
  await compare('edit after group rename', [a.id])
  assert.equal(raw(a.id).groupName, '改名')
  await cloneRepo.upsertModelIdentity({ ...(await cloneRepo.getModelIdentity('m1'))!, name: 'A 新名' })
  assert.equal((await cloneRepo.listModelIdentityLibrary()).find((item) => item.id === 'm1')!.name, 'A 新名')
  await compare('model renamed', [])
  assert.equal(raw(a.id).selectedModelIdentitySnapshot.name, 'A 新名')
  await cloneRepo.removeProjectGroup(group.id)
  assert.deepEqual(await cloneRepo.listProjectGroups(), [])
  await compare('group removed', [])

  // 草稿项目改了标题：变成普通项目要同步，改回去要按删除处理（和原来一样）
  await cloneRepo.upsertProject({ ...(await cloneRepo.getProject(scratch.id))!, title: '正式项目' })
  await compare('scratch project becomes real', [scratch.id])
  await cloneRepo.upsertProject({ ...(await cloneRepo.getProject(scratch.id))!, title: '模特创建临时项目' })
  await compare('real project becomes scratch', [`-${scratch.id}`])

  // 另一端来的项目：带着本机没有的模特，模特要补进库；不会再推回去
  const remote = { ...raw(b.id), id: 'remote-1', title: 'remote', updatedAt: Date.now(), selectedModelIdentityId: 'm-remote', selectedModelIdentitySnapshot: { id: 'm-remote', name: '另一端的模特', status: 'done', createdAt: 5, updatedAt: 5 } }
  const change = { collection: 'x', id: 'remote-1', updatedAt: remote.updatedAt, deleted: false, data: { docFileId: 'remote-doc', projectUpdatedAt: remote.updatedAt } }
  const { gzipSync } = await import('node:zlib')
  newCloud.docs.set('remote-doc', gzipSync(Buffer.from(JSON.stringify({ version: 1, roots: [], project: remote, files: {} }))))
  await receive('remote project applied', [change])
  const recovered = await cloneRepo.listModelIdentityLibrary()
  assert.ok(recovered.some((item) => item.id === 'm-remote'), 'model carried by a synced project is recovered')
  assert.deepEqual(recovered, await library())
  await compare('not echoed back', [])
  await cloneRepo.upsertProject({ ...(await cloneRepo.getProject('remote-1'))!, title: 'remote edited here' })
  await compare('remote project edited here', ['remote-1'])
  await receive('remote deletion applied', [{ ...change, updatedAt: Date.now() + 60_000, deleted: true, data: null }])
  assert.equal(await cloneRepo.getProject('remote-1'), null)
  await compare('remote deletion is not pushed again', [])

  // 别的连接（别的进程）直接写库，updatedAt 不变只改内容也要看得到
  const Sqlite = createRequire(__filename)('node:sqlite').DatabaseSync
  const other = new Sqlite(cloneSqlitePath())
  other.prepare('UPDATE clone_projects SET payload = ? WHERE id = ?').run(JSON.stringify({ ...raw(d.id), title: '模特创建临时项目' }), d.id)
  other.prepare('UPDATE clone_model_identities SET payload = ? WHERE id = ?').run(JSON.stringify({ ...(await cloneRepo.getModelIdentity('m2'))!, name: '外面改的' }), 'm2')
  other.close()
  assert.equal((await cloneRepo.listModelIdentityLibrary()).find((item) => item.id === 'm2')!.name, '外面改的')
  await compare('written by another process', [`-${d.id}`])

  // 旧版 JSON 里多出来的项目和模特照旧补进来
  await library()
  const legacyJson = join(root, 'db', 'clone-projects.json')
  await writeFile(legacyJson, JSON.stringify({ projects: [{ ...raw(b.id), id: 'from-json', updatedAt: Date.now() }], modelIdentityLibrary: [{ id: 'm-json', name: 'J', updatedAt: 1, createdAt: 1 }] }))
  await utimes(legacyJson, new Date(), new Date())
  assert.ok((await cloneRepo.listModelIdentityLibrary()).some((item) => item.id === 'm-json'))
  await compare('legacy json import', ['from-json'])
  await cloneRepo.deleteModelIdentity('m-json')
  assert.ok(!(await cloneRepo.listModelIdentityLibrary()).some((item) => item.id === 'm-json'), 'deleted model stays deleted')

  // 随机混着来：每一步都先用记住的，再和整库重读比
  const pick = <T,>(items: T[]) => items[Math.floor(Math.random() * items.length)]!
  for (let step = 0; step < 60; step += 1) {
    for (let burst = 0; burst < 3; burst += 1) {
      const live = await cloneRepo.listRawProjects()
      const models = await cloneRepo.listModelIdentityLibrary()
      const project = await cloneRepo.getProject(pick(live).id)
      await pick([
        () => cloneRepo.upsertProject({ ...project!, title: `t${step}` }),
        () => cloneRepo.upsertProject({ ...project!, selectedModelIdentityId: pick(models).id }),
        () => cloneRepo.upsertProject({ ...project!, selectedModelIdentityId: `gone-${step}`, selectedModelIdentitySnapshot: { ...models[0]!, id: `gone-${step}` } }),
        () => cloneRepo.upsertModelIdentity({ ...pick(models), name: `m${step}` }),
        () => (models.length > 3 ? cloneRepo.deleteModelIdentity(pick(models).id) : Promise.resolve()),
        () => (live.length > 4 ? cloneRepo.removeProject(project!.id) : make(`n${step}`)),
        () => make(`n${step}`, { groupId: 'no-such-group', groupName: 'x' }),
        async () => { const g = await cloneRepo.createProjectGroup({ name: `g${step}` }); await cloneRepo.upsertProject({ ...project!, groupId: g.id }) },
        () => cloneRepo.importSyncedProject({ ...project!, title: `s${step}` }, project!.updatedAt),
      ])()
    }
    const quick = await cloneRepo.listModelIdentityLibrary()
    const heads = await cloneRepo.listProjectsForSync(() => false)
    assert.deepEqual(quick.map((item) => JSON.stringify(item)).sort(), (await library()).map((item) => JSON.stringify(item)).sort(), `random step ${step}: models`)
    assert.deepEqual(heads.map(({ id, updatedAt }) => [id, updatedAt]), (await cloneRepo.listRawProjects()).map((project) => [project.id, project.updatedAt]), `random step ${step}: projects`)
    const full = await cloneRepo.listProjectsForSync(() => true)
    assert.deepEqual(full.map((item) => JSON.stringify(item.project)), (await cloneRepo.listRawProjects()).map((project) => JSON.stringify(project)), `random step ${step}: bodies`)
  }

  closeCloneSqlite()
  assert.deepEqual((await cloneRepo.listModelIdentityLibrary()).length, (await library()).length, 'reopened database is read again')
  closeCloneSqlite()
  await rm(root, { recursive: true, force: true }).catch(() => undefined)
  console.log('cloud-sync unchanged rounds smoke ok')
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
