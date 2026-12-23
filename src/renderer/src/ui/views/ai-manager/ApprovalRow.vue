<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { AlertTriangle, ArrowRight, Check, Loader2, RotateCcw, WandSparkles } from 'lucide-vue-next'
import type { AiManagerApproveOptions, AiManagerProposal } from '../../../../../shared/aiManager'
import { AI_MANAGER_TOOL_ICONS } from './toolIcons'
import WaitNote from './WaitNote.vue'
import { imgSrc, problemText, proposalRoute, readableIds } from './useAiManager'

/** 待批准页的一行：图 | 做什么 + 为什么 | 依据 | 按钮。列宽固定，所有行对齐 */
const props = defineProps<{ item: AiManagerProposal; busy: string }>()
const emit = defineEmits<{ approve: [options?: AiManagerApproveOptions]; skip: [] }>()
const { t } = useI18n()
const router = useRouter()

const isReminder = computed(() => props.item.tool === 'reminder')
const icon = computed(() => AI_MANAGER_TOOL_ICONS[props.item.tool])
/** 分类只是说明，用灰色；要你补东西的提醒用黄色，失败用红色（只有要动手的才用强烈颜色） */
const TAG: Record<string, string> = { ads: 'aim-tag--gray', content: 'aim-tag--gray', publish: 'aim-tag--gray', launch: 'aim-tag--gray', creators: 'aim-tag--gray' }
const isCreator = computed(() => props.item.area === 'creators')
const tagClass = computed(() => (props.item.status === 'failed' ? 'aim-tag--red' : isReminder.value ? 'aim-tag--amber' : TAG[props.item.area]))
/** 达人的小标签写具体做什么（审样品、发邀约…），不写「达人」 */
const tagText = computed(() => (isReminder.value ? t('aiManager.chip.reminder') : isCreator.value ? t(`aiManager.tool.${props.item.tool}.short`) : t(`aiManager.area.${props.item.area}`)))

/* 达人：名单（可以去掉某些人）、回复（可以改字） */
const people = computed(() => props.item.people || [])
const chats = computed(() => props.item.chats || [])
const showPeople = ref((props.item.people?.length || 0) > 0 && (props.item.people?.length || 0) <= 4 && !props.item.chats?.length)
const excluded = ref(new Set<string>())
const toggle = (id: string) => { const next = new Set(excluded.value); if (next.has(id)) next.delete(id); else next.add(id); excluded.value = next }
const texts = ref<Record<string, string>>({})
const textOf = (id: string, fallback: string) => texts.value[id] ?? fallback
const kept = computed(() => people.value.filter((item) => !excluded.value.has(item.id)).length)
const approveNow = () => {
  if (!isCreator.value) return emit('approve')
  const exclude = [...excluded.value]
  const edited = Object.fromEntries(Object.entries(texts.value).filter(([id, text]) => text.trim() && text !== chats.value.find((item) => item.id === id)?.reply))
  emit('approve', exclude.length || Object.keys(edited).length ? { exclude, texts: edited } : undefined)
}
const ago = (at: number) => { const h = Math.max(1, Math.round((Date.now() - at) / 3_600_000)); return h < 48 ? t('aiManager.creators.hoursAgo', { n: h }) : t('aiManager.creators.daysAgo', { n: Math.round(h / 24) }) }
const brokenAv = ref(new Set<string>())
const avOk = (url?: string) => Boolean(url && !brokenAv.value.has(url))
const avFail = (url?: string) => { if (url) brokenAv.value = new Set([...brokenAv.value, url]) }
const initial = (handle: string) => (handle || '?').replace(/^@/, '').slice(0, 1).toUpperCase()
/** 标题里「照「某条视频」」和原因重复，行里只留要做的事；完整标题放悬停提示 */
const fullTitle = computed(() => readableIds(props.item.title, t))
const title = computed(() => fullTitle.value.replace(/^照\s*「[^」]*」\s*/, '') || fullTitle.value)
const reason = computed(() => readableIds(props.item.reason, t))
const urgentWait = computed(() => props.item.waitReason.startsWith('over') || ['paused_after_errors', 'braked', 'ads_data_gap'].includes(props.item.waitReason))
/** 停下来的具体原因，直接写在卡片上 */
const waitNote = computed(() => (urgentWait.value && props.item.status === 'pending' ? readableIds(props.item.waitNote, t) : ''))
const locked = computed(() => Boolean(props.busy))
const isRunning = computed(() => props.item.status === 'running' || props.busy === props.item.id)
const imageFailed = ref(false)
const confidence = computed(() => props.item.evidence?.confidence || 0)
const metrics = computed(() => (props.item.evidence?.metrics || []).slice(0, 2))
</script>

<template>
  <div class="aim-row" :class="{ 'is-reminder': isReminder, 'is-failed': item.status === 'failed' }" :data-testid="`ai-manager-proposal-${item.tool}`">
    <span class="aim-row__pic" :class="{ 'has-image': item.imageUrl && !imageFailed }">
      <img v-if="item.imageUrl && !imageFailed" :src="imgSrc(item.imageUrl)" :alt="item.productName || ''" loading="lazy" referrerpolicy="no-referrer" @error="imageFailed = true" />
      <component :is="icon" v-else :size="20" />
    </span>

    <div class="aim-row__what">
      <b :title="fullTitle"><span class="aim-tag" :class="tagClass">{{ tagText }}</span><span class="aim-row__title">{{ title }}</span><span v-if="urgentWait" class="vg-pill vg-pill--amber">{{ t(`aiManager.wait.${item.waitReason}`) }}</span></b>
      <WaitNote v-if="waitNote" :text="waitNote" />
      <p :title="reason">{{ reason }}</p>
      <p v-if="item.claude" class="aim-row__claude" :title="item.claude.why" data-testid="ai-manager-claude-note"><span class="vg-pill" :class="item.claude.verdict === 'hold' ? 'vg-pill--amber' : 'vg-pill--violet'">{{ t(`aiManager.claude.${item.claude.verdict}`) }}</span> {{ item.claude.why }}</p>
      <p v-if="item.status === 'failed'" class="aim-row__error"><AlertTriangle :size="12" /> {{ problemText(item.error, t) }}</p>
    </div>

    <div class="aim-row__ev vg-num">
      <span v-for="(metric, index) in metrics" :key="index">{{ metric.label }} <b :class="metric.tone ? `is-${metric.tone}` : ''">{{ metric.value }}</b></span>
      <span v-if="item.change">{{ item.change.label }} <b><s>{{ item.change.from }}</s><ArrowRight :size="11" />{{ item.change.to }}</b></span>
      <span v-if="item.evidence?.impact">{{ item.evidence.impact.label }} <b :class="item.evidence.impact.tone ? `is-${item.evidence.impact.tone}` : ''">{{ item.evidence.impact.value }}</b></span>
      <span v-if="confidence">{{ t('aiManager.prop.confidence') }} <b class="aim-conf"><i v-for="n in 4" :key="n" :class="{ 'is-on': n <= confidence }"></i></b></span>
    </div>

    <div class="aim-row__act">
      <span v-if="item.queued" class="vg-pill vg-pill--amber" :data-testid="`ai-manager-queued-${item.tool}`">{{ t(item.queued === 'skip' ? 'aiManager.prop.queuedSkip' : 'aiManager.prop.queuedApprove') }}</span>
      <span v-else-if="item.status === 'running'" class="vg-muted aim-row__state"><Loader2 :size="12" class="vg-spin" /> {{ t('aiManager.prop.doing') }}</span>
      <div v-else class="aim-row__btns">
        <template v-if="isReminder">
          <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="locked" @click="emit('approve')">{{ t('aiManager.prop.gotIt') }}</button>
          <button v-if="item.route" type="button" class="vg-btn vg-btn--sm vg-btn--primary" @click="router.push(proposalRoute(item)!)">{{ t('aiManager.prop.goHandle') }}</button>
        </template>
        <template v-else>
          <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="locked" @click="emit('skip')">{{ t('aiManager.prop.skip') }}</button>
          <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="locked" :data-testid="`ai-manager-approve-${item.tool}`" @click="approveNow">
            <Loader2 v-if="isRunning" :size="13" class="vg-spin" /><RotateCcw v-else-if="item.status === 'failed'" :size="13" /><Check v-else :size="13" />
            {{ item.status === 'failed' ? t('aiManager.prop.retry') : t('aiManager.prop.approve') }}
          </button>
        </template>
      </div>
      <small v-if="!isReminder && isCreator && item.evidence?.cost">{{ item.evidence.cost }}</small>
      <small v-else-if="!isReminder">{{ item.undoable ? t('aiManager.prop.undoable') : t('aiManager.prop.notUndoable') }}</small>
      <button v-if="people.length && !chats.length && item.status === 'pending'" type="button" class="aim-row__list" @click="showPeople = !showPeople">{{ showPeople ? t('aiManager.creators.hideList') : t('aiManager.creators.showList', { n: people.length }) }}</button>
    </div>
  </div>

  <!-- 达人名单：建议、理由；点掉的人不做 -->
  <div v-if="showPeople && people.length && !chats.length" class="aim-row__people vg-num" data-testid="ai-manager-people">
    <div v-for="person in people" :key="person.id" :class="{ 'is-off': excluded.has(person.id) }">
      <span class="aim-row__av"><img v-if="avOk(person.avatar)" :src="imgSrc(person.avatar!)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="avFail(person.avatar)" /><template v-else>{{ initial(person.handle) }}</template></span>
      <span class="aim-row__who"><b>@{{ person.handle }}</b><small v-if="person.sub"> · {{ person.sub }}</small></span>
      <span class="aim-row__note" :title="person.note">{{ person.note }}</span>
      <span class="aim-row__adv">
        <span v-if="person.advice === 'approve'" class="vg-pill vg-pill--green">{{ t('aiManager.creators.adviceApprove') }}</span>
        <span v-else-if="person.advice === 'reject'" class="vg-pill vg-pill--red">{{ t('aiManager.creators.adviceReject') }}</span>
        <span v-else-if="person.advice === 'skip'" class="vg-pill">{{ t('aiManager.creators.adviceSkip') }}</span>
        <button v-if="item.status === 'pending' && person.advice !== 'skip'" type="button" class="vg-btn vg-btn--sm vg-btn--ghost" @click="toggle(person.id)">{{ excluded.has(person.id) ? t('aiManager.creators.addBack') : t('aiManager.creators.remove') }}</button>
      </span>
    </div>
    <p v-if="excluded.size">{{ t('aiManager.creators.keptCount', { n: kept, off: excluded.size }) }}</p>
  </div>

  <!-- 回消息：达人说的 + 店长写的回复（可以改） -->
  <div v-for="chat in chats" :key="chat.id" class="aim-row__chat" :class="{ 'is-off': excluded.has(chat.id) }" data-testid="ai-manager-chat">
    <div>
      <small><span class="aim-row__av is-sm"><img v-if="avOk(chat.avatar)" :src="imgSrc(chat.avatar!)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="avFail(chat.avatar)" /><template v-else>{{ initial(chat.handle) }}</template></span>@{{ chat.handle }}<template v-if="item.tool === 'creator_reply'"> · {{ ago(chat.at) }}</template></small>
      <span v-if="chat.agreed" class="km-tag success aim-row__agreed" data-testid="ai-manager-agreed">{{ t('aiManager.creators.agreed') }}</span>
      <span>{{ chat.them }}</span>
      <small v-if="chat.themZh">{{ t('aiManager.creators.zh') }}{{ chat.themZh }}</small>
      <small v-if="chat.asking" data-testid="ai-manager-asking">{{ t('aiManager.creators.asking') }}{{ chat.asking }}</small>
    </div>
    <div class="is-me">
      <small><WandSparkles :size="12" />{{ t(item.tool === 'creator_reply' ? 'aiManager.creators.managerReply' : 'aiManager.creators.managerMessage') }}<button v-if="item.status === 'pending'" type="button" class="aim-row__list" @click="toggle(chat.id)">{{ excluded.has(chat.id) ? t('aiManager.creators.addBack') : t('aiManager.creators.dontSend') }}</button></small>
      <textarea v-if="item.status === 'pending' && !excluded.has(chat.id)" class="vg-input" rows="2" :value="textOf(chat.id, chat.reply)" @input="texts = { ...texts, [chat.id]: ($event.target as HTMLTextAreaElement).value }"></textarea>
      <span v-else>{{ chat.reply }}</span>
      <small v-if="chat.replyZh && textOf(chat.id, chat.reply) === chat.reply">{{ t('aiManager.creators.zh') }}{{ chat.replyZh }}</small>
    </div>
  </div>
</template>

<style scoped>
.aim-row__agreed { align-self: flex-start; }
.aim-row__list { padding: 0; border: 0; background: none; font-size: 12px; color: var(--km-brand-text); cursor: pointer; }
.aim-row__people { margin: -4px 18px 12px 86px; overflow: hidden; border: 1px solid var(--theme-divider); border-radius: 8px; }
.aim-row__people > div { display: grid; grid-template-columns: 28px minmax(0, 1fr) minmax(0, 180px) auto; align-items: center; gap: 12px; padding: 7px 12px; border-bottom: 1px solid var(--theme-divider); font-size: 13px; color: var(--theme-text-muted); }
.aim-row__people > div:last-of-type { border-bottom: 0; }
.aim-row__people > div.is-off { opacity: .45; }
.aim-row__people p { margin: 0; padding: 6px 12px; border-top: 1px solid var(--theme-divider); font-size: 12px; color: var(--theme-text-muted); }
.aim-row__av { display: grid; place-items: center; width: 28px; height: 28px; overflow: hidden; border-radius: 50%; background: var(--theme-panel-soft); font-size: 12px; font-weight: 700; color: var(--theme-text); }
.aim-row__av.is-sm { width: 20px; height: 20px; font-size: 12px; }
.aim-row__av img { width: 100%; height: 100%; object-fit: cover; }
.aim-row__who { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.aim-row__who b { color: var(--theme-text); font-weight: 600; }
.aim-row__note { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.aim-row__adv { display: flex; align-items: center; justify-content: flex-end; gap: 6px; }
.aim-row__chat { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: -4px 18px 12px 86px; }
.aim-row__chat.is-off { opacity: .5; }
.aim-row__chat > div { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 9px 12px; border: 1px solid var(--theme-divider); border-radius: 8px; font-size: 13px; color: var(--theme-text); word-break: break-word; }
.aim-row__chat > div.is-me { border-color: color-mix(in srgb, var(--vg-accent) 35%, transparent); background: color-mix(in srgb, var(--vg-accent) 6%, transparent); }
.aim-row__chat small { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--theme-text-muted); }
.aim-row__chat small .aim-row__list { margin-left: auto; }
.aim-row__chat textarea { width: 100%; min-height: 54px; resize: vertical; font-size: 13px; }
.aim-row { display: grid; grid-template-columns: 52px minmax(0, 1fr) 220px 176px; gap: 16px; align-items: center; padding: 14px 18px; border-bottom: 1px solid var(--theme-divider); transition: background .15s; }
.aim-row:hover { background: color-mix(in srgb, var(--vg-accent) 4%, transparent); }
.aim-row__pic { display: grid; place-items: center; width: 52px; height: 52px; overflow: hidden; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--km-panel); color: var(--km-brand-text); }

.aim-row__pic img { width: 100%; height: 100%; object-fit: cover; }
.aim-row__what { min-width: 0; }
.aim-row__what b { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 14px; font-weight: 700; color: var(--theme-text); }
.aim-row__title { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.aim-row__what .aim-tag { flex: none; }
.aim-row__what .vg-pill { flex: none; }
.aim-row__what p { margin: 3px 0 0; overflow: hidden; font-size: 13px; color: var(--theme-text-muted); white-space: nowrap; text-overflow: ellipsis; }
.aim-row__what .aim-row__claude { display: block; white-space: normal; }
.aim-row__what .aim-row__error { display: flex; align-items: center; gap: 4px; color: var(--vg-red); }
.aim-row__ev { display: flex; flex-direction: column; gap: 3px; min-width: 0; font-size: 13px; color: var(--theme-text-muted); }
.aim-row__ev span { display: flex; justify-content: space-between; gap: 10px; white-space: nowrap; }
.aim-row__ev b { display: inline-flex; align-items: center; gap: 3px; overflow: hidden; color: var(--theme-text); font-weight: 600; text-overflow: ellipsis; }
.aim-row__ev b.is-bad { color: var(--sem-red); }
.aim-row__ev b.is-good { color: var(--sem-green); }
.aim-row__ev s { color: var(--theme-text-muted); font-weight: 400; }
.aim-row__act { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.aim-row__btns { display: flex; gap: 6px; }
.aim-row__act small { font-size: 12px; color: var(--theme-text-muted); }
.aim-row__state { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; }
@media (max-width: 900px) {
  .aim-row { grid-template-columns: 44px minmax(0, 1fr); }
  .aim-row__pic { width: 44px; height: 44px; }
  .aim-row__ev, .aim-row__act { grid-column: 2; align-items: flex-start; }
  .aim-row__people, .aim-row__chat { margin-left: 18px; }
  .aim-row__chat { grid-template-columns: 1fr; }
}
</style>
