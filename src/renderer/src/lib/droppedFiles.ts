/**
 * 拖进页面的文件 → 路径。桌面端直接取本机路径；网页版先传到云端（和「选择文件」一样拿到 cloudfile 路径）。
 * 只留后缀对得上的；rejected 是被挡掉的个数，页面据此提示。
 */
export async function droppedPaths(event: DragEvent, extensions: string[]) {
  const files = Array.from(event.dataTransfer?.files || [])
  const accepted = files.filter((file) => extensions.includes(file.name.split('.').pop()?.toLowerCase() || ''))
  const upload = (window.api as { uploadDropped?: (files: File[]) => Promise<string[]> }).uploadDropped
  const paths = upload && accepted.length ? await upload(accepted) : accepted.map((file) => window.api.getPathForFile(file)).filter(Boolean)
  return { paths, rejected: files.length - accepted.length }
}
