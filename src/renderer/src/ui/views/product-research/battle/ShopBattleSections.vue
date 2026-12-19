<script setup lang="ts">
import { ut } from '@/lib/uiText'
import type { BattleReportSection } from '../../../../../../shared/shopBattle'

/** 一组 AI 写的小节：小标题、一句结论、要点、表格 */
defineProps<{ sections: BattleReportSection[] }>()

/** 「价格：标价 21 万」这种开头带小标题的要点，把小标题单独标出来；「推断」另用琥珀色，和读到的事实分开 */
function splitPoint(text: string): { head: string; body: string; guess: boolean } {
  const index = text.indexOf('：')
  const head = index > 0 && index <= 22 ? text.slice(0, index) : ''
  return { head, body: head ? text.slice(index + 1) : text, guess: head === '推断' }
}
/** 推断放到最后，不打断两列排开的事实 */
const ordered = (points: string[]) => [...points.filter((item) => !splitPoint(item).guess), ...points.filter((item) => splitPoint(item).guess)]
</script>

<template>
  <div v-for="(section, s) in sections" :key="section.title" class="sbr-sub">
    <h3><i>{{ String(s + 1).padStart(2, '0') }}</i>{{ section.title }}</h3>
    <p v-if="section.lead" class="sbr-sub__lead">{{ section.lead }}</p>
    <ul v-if="section.points.length" class="sbr-sub__points">
      <li v-for="(item, index) in ordered(section.points)" :key="index" :class="{ 'is-guess': splitPoint(item).guess }">
        <em v-if="splitPoint(item).guess">{{ ut('k_4ab7348381d4') }}</em><b v-else-if="splitPoint(item).head">{{ splitPoint(item).head }}</b><span>{{ splitPoint(item).body }}</span>
      </li>
    </ul>
    <div v-if="section.table" class="prd-table-wrap">
      <table class="prd-table prd-table--compact sbr-table">
        <thead><tr><th v-for="cell in section.table.head" :key="cell">{{ cell }}</th></tr></thead>
        <tbody><tr v-for="(row, r) in section.table.rows" :key="r"><td v-for="(cell, c) in row" :key="c">{{ cell }}</td></tr></tbody>
      </table>
    </div>
  </div>
</template>
