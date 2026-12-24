/**
 * 数据放在哪：默认在 userData 里；从包里恢复时可以换到别的盘，位置记在 userData/data-location.json。
 * 只搬数据目录，登录信息仍留在 userData。
 */
import { app } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { configureAppPathRuntime, getAppPaths } from '../../lib/paths'
import { writeJsonFile } from '../../lib/storeJson'

const locationPath = () => join(app.getPath('userData'), 'data-location.json')
const fixedByEnv = () => Boolean(String(process.env.VIDEOGENERATE_DATA_DIR || '').trim())

/** 刚打开就调，要赶在任何模块用数据目录之前。盘没插上、记录坏了都算找不到，不能悄悄换回空目录 */
export function applyDataLocation(): { missing?: string } {
  const files = [locationPath(), `${locationPath()}.bak`].filter((path) => existsSync(path))
  if (fixedByEnv() || !files.length) return {}
  for (const path of files) {
    try {
      const dataDir = String(JSON.parse(readFileSync(path, 'utf8'))?.dataDir || '').trim()
      if (!dataDir) continue
      configureAppPathRuntime({ dataDir })
      return existsSync(dataDir) ? {} : { missing: dataDir }
    } catch {
      // 看下一份
    }
  }
  return { missing: files[0] }
}

export async function saveDataLocation(dataDir: string) {
  if (resolve(dataDir) === resolve(getAppPaths().dataDir)) return
  if (fixedByEnv()) throw new Error('数据位置是用环境变量指定的，不能在这里改')
  await writeJsonFile(locationPath(), { dataDir })
}

/** 有打包 / 恢复没做完：这时浏览器缓存不能放在数据目录里，否则文件夹被占着换不了 */
export function hasPendingMovingJob() {
  try {
    return Boolean(JSON.parse(readFileSync(join(app.getPath('userData'), 'duty.json'), 'utf8'))?.job)
  } catch {
    return false
  }
}
