import type { InjectionKey, Ref } from 'vue'

/** 消息页子菜单右边的位置：聊天、邀约组把自己的店铺、同步、清理放过去，不再各占一行 */
export const SUB_TOOLS: InjectionKey<Ref<HTMLElement | null>> = Symbol('creator-hub-sub-tools')
