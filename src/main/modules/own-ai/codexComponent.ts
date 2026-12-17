import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

/**
 * OpenAI 官方 Codex 组件（约 170 MB，解开约 480 MB）：不放进安装包，第一次打开开关时下载。
 * 版本和校验值写死：关命令、出图的做法是按这个版本验证的，升级要重新验证。
 */
const CODEX_VERSION = '0.178.0'
const INTEGRITY = '/U9I4O4fMDw6NHxvFhgtWnE0LVnQHIOz/dE8ktVFCH/K6dE/3AeDTa2/02KJ9/Itle7zxIyTjYepypJJmLnzAg=='
const FILE = `codex-${CODEX_VERSION}-win32-x64.tgz`
// 内容由校验值保证，所以镜像和官方源都可以用
const SOURCES = [`https://registry.npmmirror.com/@openai/codex/-/${FILE}`, `https://registry.npmjs.org/@openai/codex/-/${FILE}`]
const EXE = ['package', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe']
const STALL_MS = 60_000

export function codexSupported() {
  return process.platform === 'win32' && process.arch === 'x64'
}

export function codexExePath(root: string) {
  return join(root, `codex-${CODEX_VERSION}`, ...EXE)
}

async function sha512(file: string) {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('base64')
}

async function download(url: string, file: string, fetchImpl: typeof fetch, onPercent: (percent: number) => void) {
  const controller = new AbortController()
  // 60 秒没有新数据就算断了，换下一个源
  let timer = setTimeout(() => controller.abort(), STALL_MS)
  try {
    const res = await fetchImpl(url, { signal: controller.signal })
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    const total = Number(res.headers.get('content-length') || 0)
    let got = 0
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        got += chunk.length
        clearTimeout(timer)
        timer = setTimeout(() => controller.abort(), STALL_MS)
        if (total) onPercent(Math.min(99, Math.floor((got / total) * 100)))
        done(null, chunk)
      },
    })
    await pipeline(Readable.fromWeb(res.body as never), meter, createWriteStream(file))
  } finally {
    clearTimeout(timer)
  }
}

function untar(file: string, dir: string) {
  return new Promise<void>((resolve, reject) => {
    // Windows 10 起自带；写全路径，避免用到别处的同名程序
    const tar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    const child = spawn(tar, ['-xzf', file, '-C', dir], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    let error = ''
    child.stderr.on('data', (chunk) => (error += String(chunk)))
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`解压失败：${error.slice(0, 200)}`))))
  })
}

export async function ensureCodex(root: string, options: { fetch: typeof fetch; onPercent: (percent: number) => void }) {
  const exe = codexExePath(root)
  if (existsSync(exe)) return exe
  if (!codexSupported()) throw new Error('ChatGPT 订阅目前只支持 64 位 Windows')
  await mkdir(root, { recursive: true })
  const work = join(root, `tmp-${randomUUID()}`)
  await mkdir(work)
  try {
    const file = join(work, FILE)
    const errors: string[] = []
    let ok = false
    for (const url of SOURCES) {
      try {
        options.onPercent(0)
        await download(url, file, options.fetch, options.onPercent)
        if ((await sha512(file)) !== INTEGRITY) throw new Error('文件校验不通过')
        ok = true
        break
      } catch (error) {
        errors.push(`${new URL(url).host}: ${(error as Error).message}`)
      }
    }
    if (!ok) throw new Error(`组件下载失败，请检查网络后重试（${errors.join('；')}）`)
    const out = join(work, 'out')
    await mkdir(out)
    await untar(file, out)
    if (!existsSync(join(out, ...EXE))) throw new Error('组件不完整，请重试')
    const target = join(root, `codex-${CODEX_VERSION}`)
    await rm(target, { recursive: true, force: true })
    await rename(out, target)
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => undefined)
  }
  // 旧版本占 480 MB，换新后删掉
  for (const name of await readdir(root)) {
    if (/^codex-\d/.test(name) && name !== `codex-${CODEX_VERSION}`) await rm(join(root, name), { recursive: true, force: true }).catch(() => undefined)
  }
  return exe
}
