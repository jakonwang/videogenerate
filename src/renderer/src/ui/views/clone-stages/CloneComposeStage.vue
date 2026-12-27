<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { vNeed } from '@/lib/teamNeed'

defineProps<{
  loading: boolean
  currentProjectId: string
  finalOutputPath: string
  workflowStepText: string
  finalButtonLabel: string
  shotOutputs: Array<{ shotId: string; status: string; videoPath?: string; error?: string }>
  shotLabel: (shotId: string) => string
  shortPath: (value: string) => string
  mediaUrl: (value?: string) => string
}>()

const emit = defineEmits<{
  'compose-final': []
}>()
</script>

<template>
  <div class="clone-stage">
    <section class="stage-grid stage-grid--triple">
      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_369f4493618e') }}</h3>
            <p>{{ ut('k_80f4f83dc5f9') }}</p>
          </div>
        </div>
        <div class="shot-grid">
          <div v-for="item in shotOutputs" :key="item.shotId" class="shot-card">
            <strong>{{ shotLabel(item.shotId) }}</strong>
            <span>{{ item.status }}</span>
          </div>
        </div>
      </article>

      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_efb2472c2f95') }}</h3>
            <p>{{ ut('k_610459139a9d') }}</p>
          </div>
        </div>
        <div class="video-preview video-preview--large">
          <video v-if="finalOutputPath" :src="mediaUrl(finalOutputPath)" controls preload="metadata"></video>
          <div v-else class="stage-empty">{{ ut('k_93c658dd0d67') }}</div>
        </div>
      </article>

      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_f80e931fc907') }}</h3>
            <p>{{ ut('k_d401daf046ee') }}</p>
          </div>
        </div>
        <div class="info-list">
          <div class="info-row"><span>{{ ut('k_c903bdccd991') }}</span><strong>{{ shortPath(finalOutputPath) }}</strong></div>
          <div class="info-row"><span>{{ ut('k_8bf80fc1e27f') }}</span><strong>{{ workflowStepText }}</strong></div>
          <div class="info-row"><span>{{ ut('k_045859e7926b') }}</span><strong>{{ finalOutputPath ? ut('k_628c69ced93c') : ut('k_a7b6e9736ec6') }}</strong></div>
        </div>
        <div class="card-actions">
          <button v-need="['create','spendPoints']" class="primary-button small" type="button" :disabled="loading || !currentProjectId" @click="emit('compose-final')">
            {{ loading ? ut('k_459388d36a3f') : finalButtonLabel }}
          </button>
        </div>
      </article>
    </section>
  </div>
</template>
