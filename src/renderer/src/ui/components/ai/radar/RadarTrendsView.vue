<script setup lang="ts">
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

const changeText = (topic: TrendTopic) => (topic.change === undefined ? '' : topic.change > 3 ? `↑ ${topic.change}%` : topic.change < -3 ? `↓ ${Math.abs(topic.change)}%` : '持平')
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
        <h3><i class="cr-pf cr-pf--tiktok">T</i> TikTok 热门话题</h3>
        <select v-model="country" class="vg-select vg-select--sm" style="width: 96px" title="国家">
          <option v-for="r in regions" :key="r.code" :value="r.code">{{ r.label }}</option>
        </select>
        <select v-model="days" class="vg-select vg-select--sm" style="width: 92px" title="时间">
          <option value="7">近 7 天</option>
          <option value="30">近 30 天</option>
        </select>
        <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="boxes.tiktok.busy" title="刷新" @click="load('tiktok')"><RefreshCw :size="12" /></button>
      </div>
      <p v-if="boxes.tiktok.error" class="cr-err">{{ boxes.tiktok.error }}</p>
      <div v-if="boxes.tiktok.busy && !boxes.tiktok.loaded" class="cr-empty"><Loader2 :size="22" class="cr-spin" />正在读取…</div>
      <div v-else>
        <div class="cr-topics__row is-head"><span>#</span><span>话题</span><span>发布 / 播放</span><span>趋势</span><span /></div>
        <div v-for="topic in boxes.tiktok.topics" :key="topic.name" class="cr-topics__row" data-testid="radar-topic">
          <span class="cr-topics__n" :class="{ 'is-top': topic.rank <= 3 }">{{ topic.rank }}</span>
          <span class="cr-topics__name" :title="topic.name">{{ topic.name }}</span>
          <span class="cr-topics__num">{{ formatCount(topic.count) }}{{ topic.views ? ` / ${formatCount(topic.views)}` : '' }}</span>
          <span :class="changeClass(topic)">{{ changeText(topic) }}</span>
          <span class="cr-topics__acts">
            <button type="button" class="vg-btn vg-btn--xs" @click="emit('searchVideos', 'tiktok', topicKeyword(topic.name))">搜视频</button>
            <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" @click="emit('findSource', topicKeyword(topic.name))">找货源</button>
          </span>
        </div>
        <p v-if="boxes.tiktok.loaded && !boxes.tiktok.topics.length" class="cr-flat">这个国家暂时没有话题数据</p>
      </div>
      <div class="cr-meta"><span>TikTok 创意中心全品类话题 · 每次约 ¥0.10，12 小时内再看免费</span></div>
    </div>

    <div class="vg-card cr-box">
      <div class="cr-topics__hd">
        <h3><i class="cr-pf cr-pf--douyin">抖</i> 抖音热榜</h3>
        <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="boxes.douyin.busy" title="刷新" @click="load('douyin')"><RefreshCw :size="12" /></button>
      </div>
      <p v-if="boxes.douyin.error" class="cr-err">{{ boxes.douyin.error }}</p>
      <div v-if="boxes.douyin.busy && !boxes.douyin.loaded" class="cr-empty"><Loader2 :size="22" class="cr-spin" />正在读取…</div>
      <div v-else>
        <div class="cr-topics__row is-head"><span>#</span><span>热点</span><span>热度</span><span /><span /></div>
        <div v-for="topic in boxes.douyin.topics.slice(0, 20)" :key="topic.name" class="cr-topics__row" data-testid="radar-hot">
          <span class="cr-topics__n" :class="{ 'is-top': topic.rank <= 3 }">{{ topic.rank }}</span>
          <span class="cr-topics__name" :title="topic.name">{{ topic.name }}</span>
          <span class="cr-topics__num">{{ formatCount(topic.count) }}</span>
          <span />
          <span class="cr-topics__acts">
            <button type="button" class="vg-btn vg-btn--xs" @click="emit('searchVideos', 'douyin', topic.name)">搜视频</button>
          </span>
        </div>
      </div>
      <div class="cr-meta"><span>全站实时热点（不分品类）· 每次约 ¥0.10，12 小时内再看免费</span></div>
    </div>
  </div>
</template>
