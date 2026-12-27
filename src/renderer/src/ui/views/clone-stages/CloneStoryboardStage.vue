<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { vNeed } from '@/lib/teamNeed'

defineProps<{
  loading: boolean
  currentProjectId: string
  modelName: string
  productCount: number
  batchCount: number
  storyboardFrames: Array<{ id: string; imagePath?: string; frameIndex: number; status: string }>
  previewImage: (value?: string) => string
}>()

const emit = defineEmits<{
  'pick-model': []
  'pick-products': []
  'generate-storyboards': []
}>()
</script>

<template>
  <div class="clone-stage">
    <section class="stage-grid stage-grid--triple">
      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_f333c5aa753e') }}</h3>
            <p>{{ ut('k_0074442a40a4') }}</p>
          </div>
        </div>
        <div class="info-list">
          <div class="info-row"><span>{{ ut('k_39dab49974bf') }}</span><strong>{{ modelName || ut('k_53e2db70167f') }}</strong></div>
          <div class="info-row"><span>{{ ut('k_d5b62d32c02e') }}</span><strong>{{ productCount ? ut('k_30a97706c37b', [productCount]) : ut('k_937d465574eb') }}</strong></div>
          <div class="info-row"><span>{{ ut('k_61b3834232f5') }}</span><strong>{{ currentProjectId ? ut('k_804f944db563') : ut('k_84c08d382130') }}</strong></div>
        </div>
        <div class="card-actions">
          <button class="ghost-button small" type="button" @click="emit('pick-model')">{{ ut('k_be7dc2544329') }}</button>
          <button class="ghost-button small" type="button" @click="emit('pick-products')">{{ ut('k_287d6fd3a9f5') }}</button>
          <button v-need="['create','spendPoints']" class="primary-button small" type="button" :disabled="loading || !currentProjectId" @click="emit('generate-storyboards')">{{ ut('k_a78c01ed6d7a') }}</button>
        </div>
      </article>

      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_aba2b94ded28') }}</h3>
            <p>{{ ut('k_14526c889e49') }}</p>
          </div>
          <strong>{{ batchCount ? ut('k_a4207bd2b190', [batchCount]) : ut('k_3c04f9eb8b65') }}</strong>
        </div>
        <div class="frame-grid">
          <div v-for="frame in storyboardFrames.slice(0, 9)" :key="frame.id" class="frame-card">
            <img v-if="frame.imagePath" :src="previewImage(frame.imagePath)" alt="" />
            <div v-else class="stage-empty stage-empty--inline">{{ ut('k_aef4104370ae') }}</div>
            <strong>{{ ut('k_24f7d6982256', [frame.frameIndex + 1]) }}</strong>
            <small>{{ frame.status }}</small>
          </div>
        </div>
      </article>

      <article class="stage-panel">
        <div class="panel-head">
          <div>
            <h3>{{ ut('k_1144cac1f5f1') }}</h3>
            <p>{{ ut('k_cdfb54e8b51e') }}</p>
          </div>
        </div>
        <div class="bullet-list">
          <div class="bullet-item">{{ ut('k_98e41511e122') }}</div>
          <div class="bullet-item">{{ ut('k_15badd88293f') }}</div>
          <div class="bullet-item">{{ ut('k_ca9952fcedda') }}</div>
        </div>
      </article>
    </section>
  </div>
</template>
