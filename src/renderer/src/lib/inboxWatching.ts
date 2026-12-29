import { ref } from 'vue'

/** 屏幕上正开着哪家店的达人收件箱（没开就是空）：新回复提醒靠它决定弹不弹 */
export const watchingInbox = ref('')

export const CREATOR_HUB_PATH = '/plugins/tiktok-creator-hub'
/** 打开达人页的消息，直接到那家店、那个人 */
export const inboxLink = (shopId: string, conversationId?: string) => ({
  path: CREATOR_HUB_PATH,
  query: { tab: 'inbox', shop: shopId, ...(conversationId ? { chat: conversationId } : {}) },
})
