/**
 * 测试的临时文件夹：每次运行建一个 vgtest-XXXXXX，里面每个测试一个小文件夹，测试里的 tmpdir() 都落在这里。
 * 跑完只删自己这次建的；没过的那几个测试留着，方便查。别人建的、以前留下的一律不碰。
 */
import { mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const PREFIX = 'vgtest-'
/** 在 tsx 自己加载好以后再换临时目录：它的编译缓存还放原处，不用每个测试重新编译一遍 */
const SWITCH = pathToFileURL(join(import.meta.dirname, 'test-temp-switch.mjs')).href

export function createTestTemp(base = tmpdir()) {
  const root = mkdtempSync(join(base, PREFIX))
  let count = 0
  // fs.promises.rm 碰到目录联接只删联接本身，不会删到里面指向的真文件
  const remove = async (dir) => {
    try { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); return true } catch { return false }
  }
  return {
    root,
    /** 一个测试用的：env 直接并进子进程；tsx 跑的 .ts 要把 tsxArgs 放在测试文件前面 */
    open(isTsx) {
      const dir = join(root, String(++count))
      mkdirSync(dir)
      return {
        dir,
        env: isTsx ? { VG_TEST_TEMP: dir } : { TEMP: dir, TMP: dir, TMPDIR: dir },
        tsxArgs: isTsx ? ['--import', SWITCH] : [],
        remove: () => remove(dir),
      }
    },
    /** 收尾：空了就删掉。返回还留着的目录（没过的、或被占用删不掉的），没有就是空串 */
    async finish() {
      await rmdir(root).catch(() => {})
      try { return readdirSync(root).length ? root : '' } catch { return '' }
    },
    removeAll: () => remove(root),
    /** 以前留下的有几个，只数不删 */
    older: () => readdirSync(base).filter((name) => name.startsWith(PREFIX) && join(base, name) !== root).length,
  }
}
