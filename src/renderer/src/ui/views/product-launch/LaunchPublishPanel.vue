<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { CalendarClock, PenLine, Store } from 'lucide-vue-next'
import type { LaunchItemPublish, LaunchListingState, LaunchPost } from '../../../../../shared/productLaunch'

/** 一个商品发到哪了：每个店的上架情况、每条视频排到哪个号几点发 */
const props = defineProps<{ publish: LaunchItemPublish }>()
const emit = defineEmits<{ listing: [draftId: string]; plan: [] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`ai.launch.${key}`, params)

type PillTone = 'green' | 'blue' | 'amber' | 'red' | ''
const LISTING_TONE: Record<LaunchListingState['status'], PillTone> = { creating: 'blue', missing: 'amber', queued: 'blue', draft: 'green', review: 'blue', live: 'green', rejected: 'red', failed: 'red' }
const POST_TONE: Record<LaunchPost['status'], PillTone> = { approval: 'amber', product: 'blue', ready: 'blue', scheduled: 'blue', published: 'green', skipped: '', failed: 'red' }
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(String(locale.value), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
const posts = computed(() => props.publish.posts)
</script>

<template>
  <div class="lpp" data-testid="launch-publish">
    <div v-for="entry in publish.listings" :key="`${entry.market}-${entry.shopKey}`" class="lpp__row">
      <Store :size="15" class="lpp__icon" />
      <span class="lpp__text"><b>{{ entry.shopName }}</b><small>{{ entry.market }} · {{ k(`listingStatus.${entry.status}`) }}<template v-if="entry.error"> · {{ entry.error }}</template></small></span>
      <span class="vg-pill" :class="LISTING_TONE[entry.status] && `vg-pill--${LISTING_TONE[entry.status]}`">{{ k(`listingStatus.${entry.status}`) }}</span>
      <button v-if="entry.draftId && ['missing', 'failed', 'draft'].includes(entry.status)" type="button" class="vg-btn vg-btn--sm" @click="emit('listing', entry.draftId!)"><PenLine :size="14" />{{ entry.status === 'missing' ? k('goFix') : k('openDraft') }}</button>
    </div>
    <div v-for="post in posts" :key="post.key" class="lpp__row">
      <CalendarClock :size="15" class="lpp__icon" />
      <span class="lpp__text"><b>{{ post.accountName }}</b><small>{{ post.market }}<template v-if="post.scheduleAt"> · {{ when(post.scheduleAt) }}</template><template v-if="post.error"> · {{ post.error }}</template></small></span>
      <span class="vg-pill" :class="POST_TONE[post.status] && `vg-pill--${POST_TONE[post.status]}`">{{ k(`postStatus.${post.status}`) }}</span>
    </div>
    <button v-if="posts.length" type="button" class="vg-btn vg-btn--ghost vg-btn--sm lpp__plan" @click="emit('plan')"><CalendarClock :size="14" />{{ k('openPlan') }}</button>
  </div>
</template>

<style scoped>
.lpp { display: flex; flex-direction: column; gap: 6px; padding-top: 12px; border-top: 1px solid var(--theme-divider); }
.lpp__row { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-panel); }
.lpp__icon { flex-shrink: 0; color: var(--km-brand-text); }
.lpp__text { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
.lpp__text b { font-size: 13px; color: var(--theme-text); }
.lpp__text small { overflow: hidden; font-size: 12px; color: var(--theme-text-muted); text-overflow: ellipsis; white-space: nowrap; }
.lpp__plan { align-self: flex-start; }
</style>
