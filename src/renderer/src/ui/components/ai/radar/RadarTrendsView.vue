<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { ut } from '@/lib/uiText'
import { onMounted, reactive, ref, watch } from 'vue'
import { Loader2, RefreshCw } from 'lucide-vue-next'
import { formatCount } from '../../../../../../shared/competitorRadar'
import { CONTENT_SEARCH_PLATFORMS, topicKeyword, type TrendTopic } from '../../../../../../shared/contentRadar'

/**
 * 竞品雷达 · 看趋势：TikTok 各国热门话题、抖音热榜。
 * 抖音指数（关键词趋势）2026-12-10 实测一直采集失败，先不放；接口恢复后在右边加回来。
 */
const emit = defineEmits<{ spent: []; searchVideos: [platform: 'tiktok' | 'douyin', keyword: string]; findSource: [keyword: string] }>()

type Source = 'tiktok' | 'douyin'
type Box = { topics: TrendTopic[]; busy: boolean; error: string; loaded: boolean }
const boxes = reactive<Record<Source, Box>>({
  tiktok: { topics: [], busy: false, error: '', loaded: false },
  douyin: { topics: [], busy: false, error: '', loaded: false },
})
const country = ref('VN')
const days = ref<'7' | '30'>('7')
const regions = CONTENT_SEARCH_PLATFORMS[0]!.regions!
const clean = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

async function load(source: Source) {
  const box = boxes[source]
  box.busy = true
  box.error = ''
  try {
    const result = await window.api.contentHub.radarTopics({ source, country: country.value, days: days.value })
    box.topics = result.topics
    box.loaded = true
    emit('spent')
  } catch (cause) {
    box.error = clean(cause)
  } finally {
    box.busy = false
  }
}

const changeText = (topic: TrendTopic) => (topic.change === undefined ? '' : topic.change > 3 ? `↑ ${topic.change}%` : topic.change < -3 ? `↓ ${Math.abs(topic.change)}%` : ut('k_9af31d36a922'))
const changeClass = (topic: TrendTopic) => (topic.change === undefined ? '' : topic.change > 3 ? 'cr-up' : topic.change < -3 ? 'cr-down' : 'cr-flat')

watch([country, days], () => void load('tiktok'))
onMounted(() => {
  void load('tiktok')
  void load('douyin')
})
</script>

<template>
  <div class="cr-two" data-testid="radar-trends">
    <div class="vg-card cr-box">
      <div class="cr-topics__hd">
        <h3><i class="cr-pf cr-pf--tiktok">T</i> {{ ut('k_fa55962d3fe2') }}</h3>
        <select v-model="country" class="vg-select vg-select--sm" style="width: 96px" :title="ut('k_d879c54ee1d5')">
          <option v-for="r in regions" :key="r.code" :value="r.code">{{ r.label }}</option>
        </select>
        <select v-model="days" class="vg-select vg-select--sm" style="width: 92px" :title="ut('k_89b4aa6364ce')">
          <option value="7">{{ ut('k_f297b996dedc') }}</option>
          <option value="30">{{ ut('k_00a0a58be6ba') }}</option>
        </select>
        <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="boxes.tiktok.busy" :title="ut('k_38108eaa1d32')" v-need="['research', 'spendPoints']" @click="load('tiktok')"><RefreshCw :size="12" /></button>
      </div>
      <p v-if="boxes.tiktok.error" class="cr-err">{{ boxes.tiktok.error }}</p>
      <div v-if="boxes.tiktok.busy && !boxes.tiktok.loaded" class="cr-empty"><Loader2 :size="22" class="cr-spin" />{{ ut('k_fcabadb2a772') }}</div>
      <div v-else>
        <div class="cr-topics__row is-head"><span>#</span><span>{{ ut('k_df999acdec18') }}</span><span>{{ ut('k_d3e5db862d41') }}</span><span>{{ ut('k_376df657e6c7') }}</span><span /></div>
        <div v-for="topic in boxes.tiktok.topics" :key="topic.name" class="cr-topics__row" data-testid="radar-topic">
          <span class="cr-topics__n" :class="{ 'is-top': topic.rank <= 3 }">{{ topic.rank }}</span>
          <span class="cr-topics__name" :title="topic.name">{{ topic.name }}</span>
          <span class="cr-topics__num">{{ formatCount(topic.count) }}{{ topic.views ? ` / ${formatCount(topic.views)}` : '' }}</span>
          <span :class="changeClass(topic)">{{ changeText(topic) }}</span>
          <span class="cr-topics__acts">
            <button type="button" class="vg-btn vg-btn--xs" @click="emit('searchVideos', 'tiktok', topicKeyword(topic.name))">{{ ut('k_71aa96ba9450') }}</button>
            <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" @click="emit('findSource', topicKeyword(topic.name))">{{ ut('k_c10c863f78cc') }}</button>
          </span>
        </div>
        <p v-if="boxes.tiktok.loaded && !boxes.tiktok.topics.length" class="cr-flat">{{ ut('k_291a995f4e5c') }}</p>
      </div>
      <div class="cr-meta"><span>{{ ut('k_fe05772cadeb') }}</span></div>
    </div>

    <div class="vg-card cr-box">
      <div class="cr-topics__hd">
        <h3><i class="cr-pf cr-pf--douyin">{{ ut('k_6f0b3224aca8') }}</i> {{ ut('k_5fc9855af520') }}</h3>
        <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="boxes.douyin.busy" :title="ut('k_38108eaa1d32')" v-need="['research', 'spendPoints']" @click="load('douyin')"><RefreshCw :size="12" /></button>
      </div>
      <p v-if="boxes.douyin.error" class="cr-err">{{ boxes.douyin.error }}</p>
      <div v-if="boxes.douyin.busy && !boxes.douyin.loaded" class="cr-empty"><Loader2 :size="22" class="cr-spin" />{{ ut('k_fcabadb2a772') }}</div>
      <div v-else>
        <div class="cr-topics__row is-head"><span>#</span><span>{{ ut('k_71fe92a10119') }}</span><span>{{ ut('k_296adf951209') }}</span><span /><span /></div>
        <div v-for="topic in boxes.douyin.topics.slice(0, 20)" :key="topic.name" class="cr-topics__row" data-testid="radar-hot">
          <span class="cr-topics__n" :class="{ 'is-top': topic.rank <= 3 }">{{ topic.rank }}</span>
          <span class="cr-topics__name" :title="topic.name">{{ topic.name }}</span>
          <span class="cr-topics__num">{{ formatCount(topic.count) }}</span>
          <span />
          <span class="cr-topics__acts">
            <button type="button" class="vg-btn vg-btn--xs" @click="emit('searchVideos', 'douyin', topic.name)">{{ ut('k_71aa96ba9450') }}</button>
          </span>
        </div>
      </div>
      <div class="cr-meta"><span>{{ ut('k_486fb9dd58ff') }}</span></div>
    </div>
  </div>
</template>
