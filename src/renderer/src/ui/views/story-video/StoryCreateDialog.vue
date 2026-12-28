<script setup lang="ts">
/** 新建：选类型、商品、怎么说话，先想 3 个点子 */
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Drama, Lightbulb, LoaderCircle, Package, Sparkles } from 'lucide-vue-next'
import ProductSelectDialog from '../../components/ProductSelectDialog.vue'
import { thumbnailUrl } from '@/lib/localMedia'
import { vNeed } from '@/lib/teamNeed'
import { LOCALIZE_LANGUAGE_CODES, isLocalizeLanguage, type LocalizeLanguage } from '../../../../../shared/localize'
import { shootKindOf } from '../../../../../shared/viralKinds'
import { STORY_GENRES, type StoryCreateInput, type StoryGenre, type StoryJob, type StoryKind, type StoryVoice } from '../../../../../shared/storyVideo'
import StoryDialog from './StoryDialog.vue'
import { jobLine, languageName, sv } from './storyText'
import type { StoryProduct } from './useStoryJobs'

const props = defineProps<{ products: StoryProduct[]; busy: boolean; /** 拍续集：接着哪一集，这是第几集 */ from?: StoryJob; no?: number }>()
const emit = defineEmits<{ close: []; create: [input: StoryCreateInput] }>()
const { t } = useI18n()
const KINDS = [{ key: 'drama', icon: Drama }, { key: 'creative', icon: Sparkles }] as const
const VOICES: StoryVoice[] = ['speak', 'narrate', 'caption']
const form = reactive<{ kind: StoryKind; voice: StoryVoice; language: LocalizeLanguage; productId: string; wish: string; genre: StoryGenre | '' }>({ kind: 'drama', genre: '', voice: 'speak', language: 'vi', productId: '', wish: '' })
const picking = ref(false)
/** 选过的语言下次还用它；没选过就用店铺市场的 */
const LANGUAGE_KEY = 'story-video-language'
let languagePicked = false
function setLanguage(language: string) {
  if (!isLocalizeLanguage(language)) return
  languagePicked = true
  form.language = language
  localStorage.setItem(LANGUAGE_KEY, language)
}
onMounted(async () => {
  const last = localStorage.getItem(LANGUAGE_KEY)
  if (isLocalizeLanguage(last)) { form.language = last; return }
  const market = await window.api.storyVideo.defaultLanguage().catch(() => 'vi' as const)
  if (!languagePicked) form.language = market
})
/** 自己选过怎么说话，换类型时就不再替他改 */
let voicePicked = false
function setKind(kind: StoryKind) {
  form.kind = kind
  if (!voicePicked) form.voice = kind === 'drama' ? 'speak' : 'caption'
}
function setVoice(voice: StoryVoice) {
  voicePicked = true
  form.voice = voice
}
const product = computed(() => props.products.find((item) => item.id === form.productId))
const photo = computed(() => { const p = product.value; return thumbnailUrl(p?.coverImagePath || p?.imageUrl || p?.image || p?.cover_url || p?.image_url, 48) })
const productNote = computed(() => (product.value ? `${t(`aiManager.production.kinds.${shootKindOf(product.value as Parameters<typeof shootKindOf>[0])}`)} · ${sv('create.photos', { n: product.value.images?.length || (photo.value ? 1 : 0) })}` : ''))
const submit = () => { if (form.productId && !props.busy) emit('create', { ...(props.from ? { from: props.from.id, kind: props.from.kind, voice: props.from.voice } : { kind: form.kind, voice: form.voice, language: form.language, ...(form.kind === 'drama' && form.genre ? { genre: form.genre } : {}) }), productId: form.productId, ...(form.wish.trim() ? { wish: form.wish.trim() } : {}) }) }
</script>

<template>
  <StoryDialog :title="from ? sv('series.title', { n: no }) : sv('create.title')" :desc="from ? `${from.title || from.productName} · ${jobLine(from)}` : sv('create.desc')" :icon="Drama" :busy="busy || picking" :dirty="Boolean(form.wish.trim())" testid="story-create-dialog" @close="emit('close')">
    <p v-if="from" class="vg-notice" data-testid="story-sequel-note">{{ sv('series.keep') }}</p>
    <div v-if="!from" class="vg-field">
      <span id="story-kind" class="vg-field__label">{{ sv('create.kind') }}</span>
      <div class="sc__kinds" role="radiogroup" aria-labelledby="story-kind">
        <label v-for="item in KINDS" :key="item.key" class="sc__kind" :class="{ 'is-on': form.kind === item.key }" :data-testid="`story-kind-${item.key}`">
          <input type="radio" name="story-kind" :checked="form.kind === item.key" @change="setKind(item.key)" />
          <span class="sc__pic"><component :is="item.icon" :size="26" :stroke-width="1.6" /></span>
          <span><b>{{ sv(`kind.${item.key}`) }}</b><small>{{ sv(`create.${item.key}`) }}</small></span>
        </label>
      </div>
    </div>
    <div class="vg-field">
      <span class="vg-field__label">{{ sv('create.product') }}</span>
      <div class="sc__product">
        <span class="sc__photo"><img v-if="photo" :src="photo" alt="" /><Package v-else :size="18" /></span>
        <span class="sc__name"><template v-if="product"><b class="vg-ellipsis" :title="product.name">{{ product.name }}</b><small>{{ productNote }}</small></template><small v-else>{{ sv('create.noProduct') }}</small></span>
        <button type="button" class="vg-btn vg-btn--sm" data-testid="story-product" aria-haspopup="dialog" @click="picking = true">{{ sv(product ? 'create.changeProduct' : 'create.pickProduct') }}</button>
      </div>
    </div>
    <label v-if="!from && form.kind === 'drama'" class="vg-field">
      <span class="vg-field__label">{{ sv('create.genre') }}</span>
      <select v-model="form.genre" class="vg-select" data-testid="story-genre">
        <option value="">{{ sv('create.genreAny') }}</option>
        <option v-for="genre in STORY_GENRES" :key="genre" :value="genre">{{ sv(`genre.${genre}`) }}</option>
      </select>
    </label>
    <label v-if="!from" class="vg-field">
      <span class="vg-field__label">{{ sv('create.language') }}</span>
      <select class="vg-select" data-testid="story-language" :value="form.language" @change="setLanguage(($event.target as HTMLSelectElement).value)">
        <option v-for="code in LOCALIZE_LANGUAGE_CODES" :key="code" :value="code">{{ languageName(code) }}</option>
      </select>
      <span class="vg-field__hint">{{ sv('create.languageHint') }}</span>
    </label>
    <div v-if="!from" class="vg-field">
      <span id="story-voice" class="vg-field__label">{{ sv('create.voice') }}</span>
      <div class="vg-seg" role="group" aria-labelledby="story-voice">
        <button v-for="voice in VOICES" :key="voice" type="button" class="vg-seg__btn" :class="{ 'is-active': form.voice === voice }" :aria-pressed="form.voice === voice" :data-testid="`story-voice-${voice}`" @click="setVoice(voice)">{{ sv(`voice.${voice}`) }}</button>
      </div>
      <span class="vg-field__hint">{{ sv(`create.${form.voice}Hint${form.kind === 'drama' && form.voice !== 'caption' ? 'Drama' : ''}`, { language: languageName(form.language) }) }}</span>
    </div>
    <label class="vg-field">
      <span class="vg-field__label">{{ sv('create.wish') }}</span>
      <input v-model="form.wish" class="vg-input" maxlength="200" data-testid="story-wish" :placeholder="sv(from ? 'series.wish' : `create.wish_${form.kind}`)" @keydown.enter="!$event.isComposing && submit()" />
    </label>
    <template #foot><span>{{ sv('create.free') }}</span></template>
    <template #actions>
      <button v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--primary" data-testid="story-think" :title="form.productId ? undefined : sv('create.noProduct')" :disabled="busy || !form.productId" @click="submit"><LoaderCircle v-if="busy" class="vg-spin" /><Lightbulb v-else />{{ sv('create.go') }}</button>
    </template>
  </StoryDialog>
  <Teleport to="body"><ProductSelectDialog :open="picking" :products="products" :selected-id="form.productId" @close="picking = false" @select="form.productId = $event" /></Teleport>
</template>

<style scoped>
.sc__kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.sc__kind { position: relative; display: flex; align-items: center; gap: 12px; padding: 12px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-raised); cursor: pointer; transition: background var(--km-fast) var(--km-ease), border-color var(--km-fast) var(--km-ease); }
.sc__kind:hover { border-color: var(--km-control); }
.sc__kind.is-on { border-color: var(--km-brand); background: var(--km-selected); }
.sc__kind:has(input:focus-visible) { outline: 2px solid var(--km-focus); outline-offset: 3px; }
.sc__kind input { position: absolute; opacity: 0; pointer-events: none; }
.sc__pic { display: grid; place-items: center; flex: none; width: 54px; height: 84px; border-radius: var(--km-radius-md); background: var(--km-panel); color: var(--km-muted); }
.sc__kind.is-on .sc__pic { color: var(--km-brand-text); }
.sc__kind b { display: block; font-size: 14px; font-weight: 600; line-height: 22px; color: var(--km-text); }
.sc__kind small { display: block; font-size: 12px; line-height: 18px; color: var(--km-muted); }
.sc__product { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 7px 12px; border: 1px solid var(--km-control); border-radius: var(--km-radius-md); }
.sc__photo { display: grid; place-items: center; flex: none; width: 36px; height: 36px; overflow: hidden; border-radius: var(--km-radius-sm); background: var(--km-raised); color: var(--km-muted); }
.sc__photo img { width: 100%; height: 100%; object-fit: cover; }
.sc__name { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.sc__name b { font-size: 14px; font-weight: 500; line-height: 20px; color: var(--km-text); }
.sc__name small { font-size: 12px; line-height: 16px; color: var(--km-muted); }
</style>
