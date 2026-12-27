<script setup lang="ts">
import { ut } from '@/lib/uiText'
import type { StageItem } from './types'
import { vNeed } from '@/lib/teamNeed'

type VariantCard = {
  id: string
  rank: string
  title: string
  summary: string
  scoreLabel: number
  metrics: Array<{ label: string; value: number }>
}

defineProps<{
  loading: boolean
  currentProjectId: string
  stageItems: StageItem[]
  activeStageKey: string
  selectedVariantId: string
  selectedVariantTitle: string
  variantCards: VariantCard[]
  variantSuggestionList: string[]
  variantReferenceLines: Array<{ time: string; text: string }>
  variantAiStructureRefs: Array<{ title: string; usage: string }>
  languageText: string
}>()

const emit = defineEmits<{
  'refresh-project': []
  'generate-variants': []
  'select-variant': [variantId: string]
  'select-stage': [key: string]
}>()
</script>

<template>
  <div class="clone-stage">
    <section class="stage-panel stage-panel--hero">
      <div class="stage-hero">
        <div>
          <div class="stage-eyebrow">Clone / Variant</div>
          <h2>{{ ut('k_6518fccb68b9') }}</h2>
          <p>{{ ut('k_116e37250fe8') }}</p>
        </div>
        <div class="stage-actions">
          <button class="ghost-button small" type="button" :disabled="loading" @click="emit('refresh-project')">{{ ut('k_7cc7f07a2c03') }}</button>
          <button v-need="['create','spendPoints']" class="primary-button small" type="button" :disabled="loading || !currentProjectId" @click="emit('generate-variants')">
            {{ loading ? ut('k_57c08c730a51') : variantCards.length ? ut('k_2e19057052a3') : ut('k_6793e8ac6643') }}
          </button>
        </div>
      </div>

      <div class="stage-rail">
        <button
          v-for="(item, index) in stageItems"
          :key="item.key"
          class="stage-rail__item"
          :class="{ 'is-active': activeStageKey === item.key, 'is-done': item.done }"
          type="button"
          @click="emit('select-stage', item.key)"
        >
          <span>{{ index + 1 }}</span>
          <strong>{{ item.title }}</strong>
          <small>{{ item.done ? ut('k_e99b48a29bdf') : item.active ? ut('k_6f1972e48ec8') : ut('k_5349eb3e5762') }}</small>
        </button>
      </div>
    </section>

    <section class="stage-grid stage-grid--variant">
      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_b8a3cb935d2d') }}</h3>
            <p>{{ ut('k_4ac9cb156fce') }}</p>
          </div>
        </div>

        <div class="tab-strip">
          <button class="is-active" type="button">{{ ut('k_01c93c596577') }}</button>
          <button type="button">{{ ut('k_76e1a9ef85b2') }}</button>
          <button type="button">{{ ut('k_2a416322221b') }}</button>
        </div>

        <div class="soft-card">
          <div class="panel-subhead">
            <strong>{{ ut('k_8138b12d997e') }}</strong>
            <small>{{ languageText }}</small>
          </div>
          <p>{{ ut('k_c050bae21084') }}</p>
        </div>

        <div class="info-list">
          <div class="info-row"><span>{{ ut('k_b35446d7fc71') }}</span><strong>{{ ut('k_68348f51838a') }}</strong></div>
          <div class="info-row"><span>{{ ut('k_44b32eb7deee') }}</span><strong>60-90s</strong></div>
          <div class="info-row"><span>{{ ut('k_1435f918b6eb') }}</span><strong>{{ ut('k_b53374fb57fa') }}</strong></div>
          <div class="info-row"><span>{{ ut('k_f4f0b6f52ff6') }}</span><strong>{{ ut('k_13bff386f772') }}</strong></div>
        </div>

        <div class="soft-card">
          <div class="panel-subhead">
            <strong>{{ ut('k_52521264b831') }}</strong>
          </div>
          <div class="bullet-list">
            <div v-for="item in variantSuggestionList" :key="item" class="bullet-item">{{ item }}</div>
          </div>
        </div>
      </article>

      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_91e71ceefd90') }}</h3>
            <p>{{ ut('k_cf1c366509e9') }}</p>
          </div>
          <div class="tab-strip">
            <button class="is-active" type="button">{{ ut('k_eaf1b3133c04') }}</button>
            <button type="button">{{ ut('k_d07cee786ae5') }}</button>
          </div>
        </div>

        <div v-if="!variantCards.length" class="stage-empty stage-empty--large">{{ ut('k_bf3b72f6f955') }}</div>

        <div v-else class="variant-card-list">
          <article
            v-for="item in variantCards"
            :key="item.id"
            class="variant-score-card"
            :class="{ 'is-selected': selectedVariantId === item.id }"
          >
            <div class="variant-score-card__main">
              <div>
                <div class="panel-subhead panel-subhead--between">
                  <strong>{{ item.title || ut('k_0b4a8c4d8b67', [item.rank]) }}</strong>
                  <span v-if="selectedVariantId === item.id" class="status-chip status-chip--primary">{{ ut('k_0a3020158512') }}</span>
                </div>
                <p>{{ item.summary }}</p>
              </div>
              <div class="score-ring score-ring--small">
                <strong>{{ item.scoreLabel }}</strong>
              </div>
            </div>

            <div class="metric-list">
              <div v-for="metric in item.metrics" :key="metric.label" class="metric-row">
                <span>{{ metric.label }}</span>
                <div><em :style="{ width: `${metric.value}%` }"></em></div>
                <strong>{{ metric.value }}</strong>
              </div>
            </div>

            <div class="card-actions">
              <button class="ghost-button tiny" type="button">{{ ut('k_de61aa8e1cbc') }}</button>
              <button class="primary-button tiny" type="button" :disabled="loading" @click="emit('select-variant', item.id)">{{ ut('k_4562024ddec7') }}</button>
              <button class="ghost-button tiny" type="button">{{ ut('k_d07cee786ae5') }}</button>
            </div>
          </article>
        </div>
      </article>

      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_d1aaabbd2cc5') }}</h3>
            <p>{{ ut('k_73e0065ad792') }}</p>
          </div>
        </div>

        <div class="soft-card">
          <div class="panel-subhead">
            <strong>{{ ut('k_d77cc5a527a8') }}</strong>
            <small>{{ selectedVariantTitle || ut('k_fc552406acf5') }}</small>
          </div>
          <div class="radar-shell">
            <div class="radar-shell__core"></div>
          </div>
        </div>

        <div class="soft-card">
          <div class="panel-subhead">
            <strong>{{ ut('k_eb3da656f24f') }}</strong>
          </div>
          <div class="snippet-list">
            <div v-for="item in variantReferenceLines" :key="`${item.time}-${item.text}`" class="snippet-row">
              <span>{{ item.time }}</span>
              <strong>{{ item.text }}</strong>
            </div>
          </div>
        </div>

        <div class="soft-card">
          <div class="panel-subhead">
            <strong>{{ ut('k_d34872c30d91') }}</strong>
          </div>
          <div class="bullet-list">
            <div v-for="item in variantAiStructureRefs" :key="item.title" class="bullet-item bullet-item--between">
              <span>{{ item.title }}</span>
              <strong>{{ item.usage }}</strong>
            </div>
          </div>
        </div>
      </article>
    </section>
  </div>
</template>
