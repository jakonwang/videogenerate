import { reactive } from 'vue'

/** 打不开的达人头像（TikTok 头像地址一个月左右会过期）：记下来，界面改显示名字首字母，不出现破图标 */
export const brokenAvatars = reactive(new Set<string>())
