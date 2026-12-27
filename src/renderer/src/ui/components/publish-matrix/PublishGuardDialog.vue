<script setup lang="ts">
/** 提交前查到的事一次列完：发过的文件不能发，其余的由人决定改号还是照样发 */
import { computed } from 'vue'
import { ArrowRight, ImageOff, Info, ShieldAlert, X } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'
import { tt } from '@/lib/teamText'
import { publishGuardBlockText, publishGuardReasonText, publishGuardText as gt } from '@/lib/publishErrorText'
import type { PublishCheckItem } from '../../../../../shared/publishCheck'

export type PublishGuardRow = PublishCheckItem & { title: string; account: string; poster?: string }
const props = defineProps<{
  open: boolean
  rows: PublishGuardRow[]
  /** 这次一共要发几条 */
  total: number
  /** 整个检查出错了：只提示一次，不拦 */
  failed?: boolean
  /** 成员提交给店主批：不是直接发，按钮和说明换一下 */
  request?: boolean
}>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'keep'): void; (e: 'move'): void; (e: 'rest'): void }>()

const blocked = computed(() => props.rows.filter((row) => row.blocked))
const ask = computed(() => props.rows.filter((row) => !row.blocked && row.reasons.length))
const movable = computed(() => ask.value.filter((row) => row.move))
const clean = computed(() => props.total - blocked.value.length - ask.value.length)
const lateElsewhere = computed(() => props.rows.filter((row) => row.late && !row.blocked && !row.reasons.length).length)
const moveLabel = computed(() => {
  const names = [...new Set(movable.value.map((row) => row.move!.name))]
  return names.length === 1 ? gt('move', { name: names[0] }) : gt('move_many')
})
const groups = computed(() => [
  { key: 'ask', title: gt('ask'), rows: ask.value },
  { key: 'stop', title: gt('stop'), rows: blocked.value },
].filter((group) => group.rows.length))
const linesOf = (row: PublishGuardRow) => (row.blocked
  ? [publishGuardBlockText(row.blocked, props.rows.find((item) => item.id === row.blocked!.with)?.title || row.title)]
  : row.reasons.map(publishGuardReasonText))
</script>

<template>
  <div v-if="open" class="vg-scope vg-backdrop" @click.self="emit('close')">
    <section class="vg-dialog pgd" role="dialog" aria-modal="true" aria-labelledby="pgd-title" data-testid="publish-guard">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon"><ShieldAlert /></span>
          <div>
            <h2 id="pgd-title">{{ failed ? gt('error_title') : gt('title', { n: ask.length + blocked.length }) }}</h2>
            <p v-if="!failed">{{ gt('sub') }}</p>
          </div>
        </div>
        <button type="button" class="vg-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="18" /></button>
      </header>

      <div class="vg-dialog__body">
        <p v-if="failed" class="vg-notice vg-notice--warning"><Info :size="16" />{{ request ? tt('request.checkFailed') : gt('error', { n: total }) }}</p>
        <template v-else>
          <section v-for="group in groups" :key="group.key" class="pgd__group">
            <h3>{{ group.title }}<span class="vg-count">{{ group.rows.length }}</span></h3>
            <ul>
              <li v-for="row in group.rows" :key="row.id" :data-testid="`guard-row-${row.id}`">
                <img v-if="row.poster" :src="row.poster" alt="" />
                <span v-else class="pgd__blank"><ImageOff :size="16" /></span>
                <div class="pgd__main">
                  <b :title="row.title">{{ row.title }}</b>
                  <p v-for="(line, index) in linesOf(row)" :key="index">{{ line }}</p>
                  <div class="pgd__meta">
                    <span>{{ gt('now', { name: row.account }) }}</span>
                    <span v-if="row.move" class="km-tag success"><ArrowRight :size="12" />{{ gt('can_move', { name: row.move.name }) }}</span>
                    <span v-if="row.late && !row.blocked" class="km-tag neutral">{{ gt('late') }}</span>
                  </div>
                </div>
              </li>
            </ul>
          </section>
          <p v-if="clean || lateElsewhere" class="pgd__rest">
            <span v-if="clean">{{ gt('clean', { n: clean }) }}</span>
            <span v-if="lateElsewhere">{{ gt('late_n', { n: lateElsewhere }) }}</span>
          </p>
          <p v-if="movable.length && movable.length < ask.length" class="pgd__rest">{{ gt('stay', { n: ask.length - movable.length }) }}</p>
        </template>
      </div>

      <footer class="vg-dialog__foot">
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ failed || ask.length || clean ? ut('k_4d0b4688c787') : ut('k_6c14bd7f6f9e') }}</button>
          <button v-if="failed || ask.length" type="button" class="vg-btn" data-testid="guard-keep" @click="emit('keep')">{{ request ? tt('request.submit') : gt('keep') }}</button>
          <button v-if="movable.length" type="button" class="vg-btn vg-btn--primary" data-testid="guard-move" @click="emit('move')">{{ moveLabel }}</button>
          <button v-else-if="!failed && clean" type="button" class="vg-btn vg-btn--primary" data-testid="guard-rest" @click="emit('rest')">{{ gt('rest', { n: clean }) }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.pgd__group { display: flex; flex-direction: column; gap: 8px; }
.pgd__group h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 600; color: var(--km-text); }
.pgd__group ul { display: flex; flex-direction: column; margin: 0; padding: 0; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); list-style: none; }
.pgd__group li { display: flex; gap: 12px; padding: 12px 16px; }
.pgd__group li + li { border-top: 1px solid var(--km-line); }
.pgd__group img, .pgd__blank { flex-shrink: 0; width: 36px; height: 64px; border-radius: var(--km-radius-sm); object-fit: cover; background: var(--km-raised); }
.pgd__blank { display: grid; place-items: center; color: var(--km-muted); }
.pgd__main { display: flex; flex: 1; flex-direction: column; gap: 4px; min-width: 0; }
.pgd__main b { overflow: hidden; font-size: 14px; font-weight: 600; line-height: 20px; color: var(--km-text); text-overflow: ellipsis; white-space: nowrap; }
.pgd__main p { margin: 0; font-size: 13px; line-height: 20px; color: var(--km-body); overflow-wrap: anywhere; }
.pgd__meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; line-height: 22px; color: var(--km-muted); }
.pgd__rest { display: flex; flex-direction: column; gap: 4px; margin: 0; font-size: 13px; line-height: 20px; color: var(--km-muted); }
.pgd .vg-dialog__foot-actions { flex-wrap: wrap; justify-content: flex-end; }
</style>
