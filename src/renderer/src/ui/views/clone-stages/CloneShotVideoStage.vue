<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { vNeed } from '@/lib/teamNeed'

defineProps<{
  loading: boolean
  currentProjectId: string
  shotOutputs: Array<{ shotId: string; status: string; error?: string }>
  shotLabel: (shotId: string) => string
  failedCount: number
}>()

const emit = defineEmits<{
  'refresh-remote': []
  'generate-shot-videos': []
}>()
</script>

<template>
  <div class="clone-stage">
    <section class="stage-grid stage-grid--triple">
      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_eb9a1a28b92e') }}</h3>
            <p>{{ ut('k_a7fb16ccf1be') }}</p>
          </div>
        </div>
        <div class="info-list">
          <div class="info-row"><span>{{ ut('k_045859e7926b') }}</span><strong>{{ currentProjectId ? ut('k_535b37c05d58') : ut('k_904e8e80103f') }}</strong></div>
          <div class="info-row"><span>{{ ut('k_d44a7c7de9e8') }}</span><strong>{{ ut('k_671f3b57d59f', [failedCount]) }}</strong></div>
        </div>
        <div class="card-actions">
          <button class="ghost-button small" type="button" :disabled="loading || !currentProjectId" @click="emit('refresh-remote')">{{ ut('k_afeb896ef088') }}</button>
          <button v-need="['create','spendPoints']" class="primary-button small" type="button" :disabled="loading || !currentProjectId" @click="emit('generate-shot-videos')">
            {{ loading ? ut('k_57c08c730a51') : ut('k_dc9d1f231e98') }}
          </button>
        </div>
      </article>

      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_15ee8ee27166') }}</h3>
            <p>{{ ut('k_3e3ab3743214') }}</p>
          </div>
        </div>
        <div class="shot-grid">
          <div v-for="item in shotOutputs" :key="item.shotId" class="shot-card" :class="{ 'is-error': item.error }">
            <strong>{{ shotLabel(item.shotId) }}</strong>
            <span>{{ item.status }}</span>
            <small>{{ item.error || ut('k_a147825d0a2d') }}</small>
          </div>
        </div>
      </article>

      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_539dbfbf2ff6') }}</h3>
            <p>{{ ut('k_2d9ea42b8014') }}</p>
          </div>
        </div>
        <div class="bullet-list">
          <div class="bullet-item">{{ ut('k_8fb4d62e2127') }}</div>
          <div class="bullet-item">{{ ut('k_1876d78fb165') }}</div>
          <div class="bullet-item">{{ ut('k_4d949b58d691') }}</div>
        </div>
      </article>
    </section>
  </div>
</template>
