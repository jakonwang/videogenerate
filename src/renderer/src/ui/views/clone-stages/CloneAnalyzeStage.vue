<script setup lang="ts">
import { ut } from '@/lib/uiText'
import type { StageItem } from './types'
import { vNeed } from '@/lib/teamNeed'

defineProps<{
  loading: boolean
  stageItems: StageItem[]
  activeStageKey: string
  projectDisplayName: string
  analyzeTagList: string[]
  analyzeScore: number
  analyzeEngineRows: Array<{ label: string; value: string; status: string }>
  storyBeats: Array<{ id: string; purpose: string; productRole: string }>
  referenceSourcePath: string
  modelPreviewUrl: string
  modelName: string
  modelId: string
  currentProjectId: string
  durationText: string
  resolutionText: string
  uploadTimeText: string
  statusText: string
  localeText: string
  productThumbs: string[]
  stageLog: string
  queueCountText: string
  safeText: (value: unknown, fallback: string) => string
  shortPath: (value: string) => string
  mediaUrl: (value?: string) => string
  previewImage: (value?: string) => string
}>()

const emit = defineEmits<{
  'pick-reference': []
  'refresh-project': []
  'create-blueprint': []
  'select-stage': [key: string]
}>()

function beatTime(index: number) {
  return ['0-3s', '3-15s', '15-45s', '45-70s', '70-83s'][index] ?? ut('k_905d8ca5e0b3')
}
</script>

<template>
  <div class="clone-stage">
    <section class="stage-panel stage-panel--hero">
      <div class="stage-hero">
        <div>
          <div class="stage-eyebrow">Clone / Analyze</div>
          <h2>{{ ut('k_17555e6f390e') }}</h2>
          <p>{{ ut('k_5059f80be2c7') }}</p>
        </div>
        <div class="stage-actions">
          <button class="ghost-button small" type="button" :disabled="loading" @click="emit('refresh-project')">{{ ut('k_7cc7f07a2c03') }}</button>
          <button v-need="['create','spendPoints']" class="primary-button small" type="button" :disabled="loading" @click="emit('create-blueprint')">
            {{ loading ? ut('k_2c2a1493ca90') : ut('k_4769da8dd617') }}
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

    <section class="stage-grid stage-grid--analyze">
      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_ce9406ae8fc8') }}</h3>
            <p>{{ ut('k_18a8821967fd') }}</p>
          </div>
          <button class="ghost-button tiny" type="button" @click="emit('pick-reference')">{{ ut('k_76599b43e38a') }}</button>
        </div>

        <div class="video-preview">
          <video v-if="referenceSourcePath" :src="mediaUrl(referenceSourcePath)" controls preload="metadata"></video>
          <div v-else class="stage-empty">{{ ut('k_607204bff35a') }}</div>
        </div>

        <div class="info-list">
          <div class="info-row">
            <span>{{ ut('k_49deaf7da20d') }}</span>
            <strong>{{ safeText(shortPath(referenceSourcePath), '--') }}</strong>
          </div>
          <div class="info-row">
            <span>{{ ut('k_29d0552d2e4c') }}</span>
            <strong>{{ durationText }}</strong>
          </div>
          <div class="info-row">
            <span>{{ ut('k_cde9b52b2395') }}</span>
            <strong>{{ resolutionText }}</strong>
          </div>
          <div class="info-row">
            <span>{{ ut('k_62e951a692ff') }}</span>
            <strong>{{ statusText }}</strong>
          </div>
        </div>
      </article>

      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_bc2c6108be10') }}</h3>
            <p>{{ ut('k_d7a7c644dc0d') }}</p>
          </div>
          <div class="tab-strip">
            <button class="is-active" type="button">{{ ut('k_953c96d7ddff') }}</button>
            <button type="button">{{ ut('k_6d29dedb7c7d') }}</button>
            <button type="button">{{ ut('k_6e8e0c3eeeac') }}</button>
          </div>
        </div>

        <div class="beat-grid">
          <article v-for="(item, index) in storyBeats.slice(0, 5)" :key="item.id" class="beat-card">
            <small>{{ beatTime(index) }}</small>
            <strong>{{ safeText(item.purpose, ut('k_c2906ba20e15')) }}</strong>
            <span>{{ safeText(item.productRole, ut('k_07f28d9ba97e')) }}</span>
          </article>
          <article v-if="!storyBeats.length" v-for="index in 5" :key="`placeholder-${index}`" class="beat-card beat-card--ghost">
            <small>{{ beatTime(index - 1) }}</small>
            <strong>{{ ut('k_98c9a824bd02') }}</strong>
            <span>{{ ut('k_0dd98ad009e3') }}</span>
          </article>
        </div>

        <div class="analysis-lower">
          <div class="script-snippet">
            <div class="panel-subhead">
              <strong>{{ ut('k_f38f4d435427') }}</strong>
              <small>{{ localeText }}</small>
            </div>
            <div class="snippet-list">
              <div v-for="(item, index) in storyBeats.slice(0, 5)" :key="`${item.id}-line`" class="snippet-row">
                <span>{{ beatTime(index) }}</span>
                <strong>{{ safeText(item.purpose, ut('k_3a53c02a68b0')) }}</strong>
              </div>
              <div v-if="!storyBeats.length" class="stage-empty stage-empty--inline">{{ ut('k_73c8c544b33f') }}</div>
            </div>
          </div>

          <div class="score-card">
            <span>{{ ut('k_6cbf51cd672e') }}</span>
            <div class="score-ring">
              <strong>{{ analyzeScore }}</strong>
            </div>
            <small>{{ ut('k_47fe96f5e1f1') }}</small>
          </div>
        </div>
      </article>

      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_ddfdb620a367') }}</h3>
            <p>{{ ut('k_88e53fe4751a') }}</p>
          </div>
        </div>

        <div class="info-list">
          <div class="info-row">
            <span>{{ ut('k_3e7255522b33') }}</span>
            <strong>{{ projectDisplayName }}</strong>
          </div>
          <div class="info-row">
            <span>{{ ut('k_8a4eb1622323') }}</span>
            <strong>{{ currentProjectId || 'Draft' }}</strong>
          </div>
          <div class="info-row">
            <span>{{ ut('k_68407a83b39c') }}</span>
            <strong>{{ localeText }}</strong>
          </div>
          <div class="info-row">
            <span>{{ ut('k_109db238270e') }}</span>
            <strong>{{ uploadTimeText }}</strong>
          </div>
        </div>

        <div class="tag-list">
          <span v-for="tag in analyzeTagList" :key="tag">{{ tag }}</span>
        </div>

        <div class="linked-card">
          <img v-if="modelPreviewUrl" :src="modelPreviewUrl" alt="" />
          <div>
            <strong>{{ modelName || ut('k_b7658d6cb147') }}</strong>
            <small>{{ modelId || ut('k_86e914f6d7ce') }}</small>
          </div>
        </div>

        <div class="thumb-strip">
          <img v-for="item in productThumbs.slice(0, 4)" :key="item" :src="previewImage(item)" alt="" />
          <div v-if="!productThumbs.length" class="stage-empty stage-empty--inline">{{ ut('k_7bfb039669cc') }}</div>
        </div>
      </article>
    </section>

    <section class="stage-grid stage-grid--footer">
      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_83856208eaba') }}</h3>
            <p>{{ ut('k_38f21ae4bb30') }}</p>
          </div>
          <strong>{{ queueCountText }}</strong>
        </div>
        <div class="stage-log-card">{{ stageLog }}</div>
      </article>

      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_fc5100b0a798') }}</h3>
            <p>{{ ut('k_6dc5c5c35ea8') }}</p>
          </div>
        </div>
        <div class="info-list">
          <div v-for="item in analyzeEngineRows" :key="item.label" class="info-row">
            <span>{{ item.label }}</span>
            <strong>{{ item.value }} · {{ item.status }}</strong>
          </div>
        </div>
      </article>
    </section>
  </div>
</template>
