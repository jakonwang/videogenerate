/** 成员登录时，发布任务在店主的电脑上。这里只放一个入口，不直接引用登录那块（服务器上也会用到混剪） */
export type OwnerPublisher = {
  listTasks: () => Promise<any[]>
  createDraftsFromPaths: (input: { paths: string[]; defaults?: Record<string, any> }) => Promise<any[]>
}
let source: () => OwnerPublisher | null = () => null
export function setOwnerPublisher(next: () => OwnerPublisher | null) {
  source = next
}
/** 店主自己、没登录成员时是 null：用本机的 */
export const ownerPublisher = () => source()
