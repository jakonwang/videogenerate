/** 手机审核：配对码、只认店主、密钥加密存，以及设置卡片用到的文案 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime, getAppPaths } from '../src/main/lib/paths'
import { createPairing, isOwner } from '../src/main/modules/chat-approval/binding'
import { createSecretStore } from '../src/main/modules/chat-approval/secret'
import type { InboundText, InboundWho, Owner } from '../src/main/modules/chat-approval/types'
import { CHAT_APPROVAL_KINDS } from '../src/shared/chatApproval'

const me: InboundWho = { openId: 'ou_1', tenantKey: 't_1', chatId: 'oc_1', chatType: 'p2p' }
const say = (text: string, who: Partial<InboundWho> = {}): InboundText => ({ eventId: 'e', at: 0, messageId: 'm', text, who: { ...me, ...who } })

function binding() {
  let clock = 1_000
  const pairing = createPairing(() => clock)
  assert.equal(pairing.current(), undefined)
  assert.equal(pairing.tryBind(say('123456')), 'none', '没在配对')

  const first = pairing.start()
  assert.match(first.code, /^\d{6}$/)
  assert.equal(first.until, clock + 600_000)
  assert.deepEqual(pairing.current(), first)
  const wrong = first.code === '000000' ? '000001' : '000000'

  // 不算次数的：不是 6 位数字、群里的、身份不全
  for (let i = 0; i < 10; i += 1) {
    for (const text of ['你好', '12345', '1234567', `码 ${first.code}`, '']) assert.equal(pairing.tryBind(say(text)), 'none')
    assert.equal(pairing.tryBind(say(wrong, { chatType: 'group' })), 'none')
  }
  assert.equal(pairing.tryBind(say(first.code, { chatType: 'group' })), 'none', '群里发对了也不绑')
  assert.equal(pairing.tryBind(say(first.code, { openId: '' })), 'none')
  assert.deepEqual(pairing.current(), first)

  // 错 4 次还能绑，绑完码就作废
  for (let i = 0; i < 4; i += 1) assert.equal(pairing.tryBind(say(wrong)), 'wrong')
  assert.equal(pairing.tryBind(say(` ${first.code}\n`)), 'bound')
  assert.equal(pairing.current(), undefined)
  assert.equal(pairing.tryBind(say(first.code)), 'none', '一个码只能用一次')

  // 错 5 次作废
  const second = pairing.start()
  const wrong2 = second.code === '000000' ? '000001' : '000000'
  for (let i = 0; i < 5; i += 1) assert.equal(pairing.tryBind(say(wrong2)), 'wrong')
  assert.equal(pairing.current(), undefined)
  assert.equal(pairing.tryBind(say(second.code)), 'none')

  // 过期；全角数字也认；clear
  const third = pairing.start()
  clock = third.until - 1
  assert.ok(pairing.current())
  clock = third.until
  assert.equal(pairing.tryBind(say(third.code)), 'none')
  assert.equal(pairing.current(), undefined)
  const wide = pairing.start().code.replace(/\d/g, (n) => String.fromCharCode(0xff10 + Number(n)))
  assert.equal(pairing.tryBind(say(wide)), 'bound')
  pairing.start()
  pairing.clear()
  assert.equal(pairing.current(), undefined)

  const owner: Owner = { openId: 'ou_1', tenantKey: 't_1', chatId: 'oc_1', boundAt: 1 }
  assert.equal(isOwner(owner, me), true)
  assert.equal(isOwner(undefined, me), false)
  for (const other of [{ openId: 'x' }, { tenantKey: 'x' }, { chatId: 'x' }, { chatType: 'group' as const }]) assert.equal(isOwner(owner, { ...me, ...other }), false, JSON.stringify(other))
  assert.equal(isOwner({ ...owner, tenantKey: '' }, { ...me, tenantKey: '' }), false, '空的对空的不算')
}

async function secrets() {
  let available = true
  const store = createSecretStore({
    available: () => available,
    encrypt: (value) => Buffer.from(value).reverse().toString('base64'),
    decrypt: (value) => {
      if (value === 'broken') throw new Error('bad ciphertext')
      return Buffer.from(value, 'base64').reverse().toString()
    },
  })
  const { dbDir } = getAppPaths()
  const everything = async () => (await Promise.all((await readdir(dbDir)).map((name) => readFile(path.join(dbDir, name), 'utf8')))).join('\n')

  assert.deepEqual(await store.read(), { appId: '', secret: '' })
  await assert.rejects(store.save({ appId: 'cli_a' }), /请填写 App Secret/)
  await assert.rejects(store.save({ appId: ' ', secret: 'topsecret' }), /请填写 App ID/)
  await store.save({ appId: ' cli_a ', secret: ' topsecret ' })
  assert.deepEqual(await store.read(), { appId: 'cli_a', secret: 'topsecret' })
  assert.ok(!(await everything()).includes('topsecret'), '文件里不能有明文')
  await store.save({ appId: 'cli_b', secret: '' })
  assert.deepEqual(await store.read(), { appId: 'cli_b', secret: 'topsecret' }, '留空 = 不改')

  const cipher = Buffer.from('topsecret').reverse().toString('base64')
  assert.ok((await everything()).includes(cipher))
  await store.clear()
  assert.deepEqual(await store.read(), { appId: '', secret: '' })
  assert.ok(!(await everything()).includes(cipher), '备份文件里也要清掉')

  available = false
  await assert.rejects(store.save({ appId: 'cli_a', secret: 'plain-text' }), /安全存储不可用/)
  available = true
  await assert.rejects(createSecretStore({ available: () => true, encrypt: () => null, decrypt: () => null }).save({ appId: 'cli_a', secret: 'plain-text' }), /加密失败/)
  assert.ok(!(await everything()).includes('plain-text'))

  const file = (await readdir(dbDir)).find((name) => name.endsWith('.json'))!
  await writeFile(path.join(dbDir, file), JSON.stringify({ appId: 'cli_a', secret: 'broken' }))
  assert.deepEqual(await store.read(), { appId: 'cli_a', secret: '' }, '密文坏了当没填')
  await assert.rejects(store.save({ appId: 'cli_a' }), /请填写 App Secret/)
}

async function texts() {
  const src = path.join(__dirname, '../src/renderer/src')
  const vue = await readFile(path.join(src, 'ui/components/settings/PhoneApprovalCard.vue'), 'utf8')
  const used = new Set([...vue.matchAll(/'ai\.phoneApproval\.([\w.]+)'/g)].map((match) => match[1]!))
  for (const kind of CHAT_APPROVAL_KINDS) used.add(`kinds.${kind}`)
  for (const key of ['quietFrom', 'quietTo', ...[1, 2, 3, 4, 5, 6].map((n) => `steps.${n}`)]) used.add(key)
  const flat = (value: object, prefix = ''): string[] => Object.entries(value).flatMap(([key, item]) => (typeof item === 'string' ? [prefix + key] : flat(item, `${prefix}${key}.`)))
  for (const name of await readdir(path.join(src, 'locales/ai'))) {
    const group = JSON.parse(await readFile(path.join(src, 'locales/ai', name), 'utf8')).phoneApproval
    assert.deepEqual(flat(group).sort(), [...used].sort(), name)
  }
}

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-chat-approval-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    binding()
    await secrets()
    await texts()
    console.log('chat-approval-binding smoke ok')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
