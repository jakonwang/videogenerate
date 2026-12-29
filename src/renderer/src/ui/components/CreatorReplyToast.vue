<script setup lang="ts">
// 达人新回复提醒：在哪个页面都弹；正开着那家店的收件箱就不弹。点电脑右下角的系统通知也从这里跳过去。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { MessageSquareReply, X } from 'lucide-vue-next'
import type { InboxChange } from '../../../../shared/creatorInbox'
import { inboxLink, watchingInbox } from '@/lib/inboxWatching'

type Notice = { id: number; shopId: string; fresh: InboxChange['fresh'] }
const SHOW_MS = 12_000
const { t } = useI18n()
const router = useRouter()
/** 一家店一条，几家店同时来就一条条弹 */
const notices = ref<Notice[]>([])
const notice = computed(() => notices.value[0])
const names = computed(() => notice.value?.fresh.slice(0, 3).map((item) => item.handle) || [])

function add({ shopId, fresh }: InboxChange) {
  if (!fresh?.length || watchingInbox.value === shopId) return
  const old = notices.value.find((item) => item.shopId === shopId)
  const next: Notice = { id: Date.now(), shopId, fresh: [...(old?.fresh || []).filter((item) => !fresh.some((one) => one.conversationId === item.conversationId)), ...fresh] }
  notices.value = old ? notices.value.map((item) => (item === old ? next : item)) : [...notices.value, next]
}
const drop = (shopId: string) => { notices.value = notices.value.filter((item) => item.shopId !== shopId) }
function open(shopId: string, conversationId?: string) {
  drop(shopId)
  void router.push(inboxLink(shopId, conversationId))
}

let timer: ReturnType<typeof setTimeout> | undefined
watch(() => notice.value?.id, () => {
  clearTimeout(timer)
  const shopId = notice.value?.shopId
  if (shopId) timer = setTimeout(() => drop(shopId), SHOW_MS)
})
// 自己走到了那家店的收件箱：不用再提醒
watch(watchingInbox, (shopId) => { if (shopId) drop(shopId) })

const stops: Array<(() => void) | undefined> = []
onMounted(() => {
  const api = window.api?.tiktokCreatorHub
  stops.push(api?.onInboxChanged?.(add), api?.onInboxOpen?.((payload) => open(payload.shopId, payload.conversationId)))
})
onBeforeUnmount(() => {
  clearTimeout(timer)
  for (const stop of stops) stop?.()
})
</script>

<template>
  <Teleport to="body">
    <Transition name="vg-toast">
      <div v-if="notice" :key="notice.shopId" class="vg-scope vg-toast reply-toast" role="status" data-testid="creator-hub-reply-toast">
        <MessageSquareReply :size="16" />
        <span><b>{{ t('creatorHub.inbox.toast.title', { n: notice.fresh.length }) }}</b><small>{{ names.join('、') }}<template v-if="notice.fresh.length > names.length"> {{ t('creatorHub.inbox.toast.more', { n: notice.fresh.length - names.length }) }}</template></small></span>
        <button class="vg-btn vg-btn--sm vg-btn--primary" data-testid="creator-reply-open" @click="open(notice.shopId, notice.fresh[0]?.conversationId)">{{ t('creatorHub.inbox.toast.open') }}</button>
        <button class="vg-icon-btn" :aria-label="t('creatorHub.actions.close')" @click="drop(notice.shopId)"><X :size="14" /></button>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.reply-toast { gap: 12px; padding: 10px 12px 10px 16px; }
.reply-toast > svg { flex: none; color: var(--km-brand-text); }
.reply-toast > span { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.reply-toast small { color: var(--km-muted); font-size: 12px; }
</style>
