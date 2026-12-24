import type { MovingProgress } from '../../../shared/moving'

export const GB = 1024 ** 3

export function formatSize(bytes: number) {
  const value = Math.max(0, Number(bytes) || 0)
  if (value < 1024 ** 2) return `${Math.ceil(value / 1024)} KB`
  if (value < GB) return `${Math.round(value / 1024 ** 2)} MB`
  return `${(value / GB).toFixed(1)} GB`
}

/** 主进程抛出的错误带一段英文前缀，用户不需要看 */
export function errorText(error: unknown) {
  return (error instanceof Error ? error.message : String(error ?? ''))
    .replace(/^Error invoking remote method '[^']*':\s*/, '')
    .replace(/^\w*Error:\s*/, '')
    .trim() || '没做成，再试一次'
}

/** 还要多久：看最近半分钟的速度；数据太少、速度不明时返回 null，不乱猜 */
export function createEta(now: () => number = Date.now) {
  let samples: Array<{ at: number; bytes: number }> = []
  return {
    push(progress: MovingProgress | null): number | null {
      if (progress?.phase !== 'copy' || !progress.totalBytes) { samples = []; return null }
      const at = now()
      const last = samples[samples.length - 1]
      if (last && progress.doneBytes < last.bytes) samples = []
      samples = [...samples.filter((sample) => at - sample.at <= 30_000), { at, bytes: progress.doneBytes }]
      const first = samples[0]!
      const copied = progress.doneBytes - first.bytes
      if (at - first.at < 8_000 || copied < 20 * 1024 ** 2) return null
      return ((progress.totalBytes - progress.doneBytes) / copied) * (at - first.at)
    },
  }
}

export function formatLeft(ms: number) {
  const minutes = Math.ceil(ms / 60_000)
  if (minutes <= 1) return '不到 1 分钟'
  if (minutes < 60) return `大约 ${minutes} 分钟`
  const rest = Math.round((minutes % 60) / 10) * 10
  const hours = Math.floor(minutes / 60) + (rest === 60 ? 1 : 0)
  return rest && rest < 60 ? `大约 ${hours} 小时 ${rest} 分钟` : `大约 ${hours} 小时`
}
