<script setup lang="ts">
/** 设置 → AI 平台 / 模型能力 / 七牛云（电脑端设置页和网页版设置共用，数据见 useModelSettings）。 */
import { useI18n } from 'vue-i18n'
import { Clapperboard, Cloud, Image as ImageIcon, KeyRound, MessagesSquare } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'
import type { ModelSettings } from '../../composables/useModelSettings'

const props = defineProps<{ ms: ModelSettings; section: string }>()
const { t } = useI18n()
const {
  modelVisibleSecrets,
  modelCredentials,
  providerMeta,
  videoPrimaryPlatformBinding,
  imagePrimaryPlatformBinding,
  chatPrimaryPlatformBinding,
  videoPlatformOptions,
  imagePlatformOptions,
  chatPlatformOptions,
  videoPrimaryModelBinding,
  imagePrimaryModelBinding,
  chatPrimaryModelBinding,
  platformCards,
  toggleModelSecret,
  modelSecretType,
  providerApiKey,
  providerHost,
  assignProviderApiKey,
  assignProviderHost,
} = props.ms
</script>

<template>
  <section v-if="section === 'platforms'" class="vg-card vg-card--flush">
    <div class="vg-card__head">
      <span class="vg-card__title"><KeyRound :size="16" /> {{ t('settings.sections.platforms.label') }} <small>{{ t('settings.platforms.subtitle') }}</small></span>
    </div>
    <div class="set-row">
      <KeyRound :size="18" />
      <div class="set-row__name"><h3>TikHub</h3><p>{{ ut('k_lay_core_tikhub') }}</p></div>
      <div class="set-row__fields">
        <div class="vg-field">
          <span class="vg-field__label">{{ t('settings.platforms.fields.apiKey') }}</span>
          <div class="vg-row set-secret">
            <input v-model="modelCredentials.tikhubApiKey" class="vg-input" :type="modelSecretType('tikhubApiKey')" placeholder="TikHub bearer token" :aria-label="`TikHub ${t('settings.platforms.fields.apiKey')}`" />
            <button class="vg-btn vg-btn--sm" type="button" @click="toggleModelSecret('tikhubApiKey')">{{ modelVisibleSecrets.tikhubApiKey ? t('settings.common.hide') : t('settings.common.show') }}</button>
          </div>
        </div>
      </div>
    </div>
    <div v-for="card in platformCards" :key="card.provider" class="set-row">
      <component :is="card.icon" :size="18" />
      <div class="set-row__name"><h3>{{ card.title }}</h3><p>{{ card.desc }}</p></div>
      <div class="set-row__fields">
        <div class="vg-field">
          <span class="vg-field__label">{{ t('settings.platforms.fields.apiKey') }}</span>
          <div class="vg-row set-secret">
            <input
              class="vg-input"
              :value="providerApiKey(card.provider)"
              :type="modelSecretType(providerMeta[card.provider].keyName)"
              :aria-label="`${card.title} ${t('settings.platforms.fields.apiKey')}`"
              @input="assignProviderApiKey(card.provider, ($event.target as HTMLInputElement).value)"
            />
            <button class="vg-btn vg-btn--sm" type="button" @click="toggleModelSecret(providerMeta[card.provider].keyName)">{{ modelVisibleSecrets[providerMeta[card.provider].keyName] ? t('settings.common.hide') : t('settings.common.show') }}</button>
          </div>
        </div>
        <label class="vg-field">
          <span class="vg-field__label">{{ providerMeta[card.provider].hostLabel }}</span>
          <input
            class="vg-input"
            :value="providerHost(card.provider)"
            :placeholder="providerMeta[card.provider].hostPlaceholder"
            @input="assignProviderHost(card.provider, ($event.target as HTMLInputElement).value)"
          />
        </label>
      </div>
    </div>
  </section>

  <section v-else-if="section === 'capabilities'" class="vg-card vg-card--flush">
    <div class="vg-card__head">
      <span class="vg-card__title">{{ t('settings.sections.capabilities.label') }} <small>{{ t('settings.capabilities.subtitle') }}</small></span>
    </div>
    <div class="set-row">
      <Clapperboard :size="18" />
      <div class="set-row__name"><h3>{{ t('settings.capabilities.video.title') }}</h3><p>{{ ut('k_lay_core_cap_video') }}</p></div>
      <div class="set-row__fields">
        <label class="vg-field">
          <span class="vg-field__label">{{ t('settings.capabilities.fields.primaryPlatform') }}</span>
          <select v-model="videoPrimaryPlatformBinding" class="vg-select">
            <option v-for="option in videoPlatformOptions" :key="`video-${option.id}`" :value="option.id">{{ option.label }}</option>
          </select>
        </label>
        <label class="vg-field">
          <span class="vg-field__label">{{ t('settings.capabilities.fields.primaryModel') }}</span>
          <input v-model="videoPrimaryModelBinding" class="vg-input" :placeholder="t('settings.capabilities.placeholders.videoPrimaryModel')" />
        </label>
      </div>
    </div>
    <div class="set-row">
      <ImageIcon :size="18" />
      <div class="set-row__name"><h3>{{ t('settings.capabilities.image.title') }}</h3><p>{{ ut('k_lay_core_cap_image') }}</p></div>
      <div class="set-row__fields">
        <label class="vg-field">
          <span class="vg-field__label">{{ t('settings.capabilities.fields.primaryPlatform') }}</span>
          <select v-model="imagePrimaryPlatformBinding" class="vg-select">
            <option v-for="option in imagePlatformOptions" :key="`image-${option.id}`" :value="option.id">{{ option.label }}</option>
          </select>
        </label>
        <label class="vg-field">
          <span class="vg-field__label">{{ t('settings.capabilities.fields.primaryModel') }}</span>
          <input v-model="imagePrimaryModelBinding" class="vg-input" :placeholder="t('settings.capabilities.placeholders.imagePrimaryModel')" />
        </label>
        <label class="vg-field set-row__short">
          <span class="vg-field__label">{{ t('settings.capabilities.fields.imageQuality') }}</span>
          <select v-model="modelCredentials.openaiImageQuality" class="vg-select">
            <option value="low">{{ t('settings.capabilities.quality.low') }}</option>
            <option value="medium">{{ t('settings.capabilities.quality.medium') }}</option>
            <option value="high">{{ t('settings.capabilities.quality.high') }}</option>
          </select>
        </label>
      </div>
    </div>
    <div class="set-row">
      <MessagesSquare :size="18" />
      <div class="set-row__name"><h3>{{ t('settings.capabilities.chat.title') }}</h3><p>{{ ut('k_lay_core_cap_chat') }}</p></div>
      <div class="set-row__fields">
        <label class="vg-field">
          <span class="vg-field__label">{{ t('settings.capabilities.fields.primaryPlatform') }}</span>
          <select v-model="chatPrimaryPlatformBinding" class="vg-select">
            <option v-for="option in chatPlatformOptions" :key="`chat-${option.id}`" :value="option.id">{{ option.label }}</option>
          </select>
        </label>
        <label class="vg-field">
          <span class="vg-field__label">{{ t('settings.capabilities.fields.primaryModel') }}</span>
          <input v-model="chatPrimaryModelBinding" class="vg-input" :placeholder="t('settings.capabilities.placeholders.chatPrimaryModel')" />
        </label>
      </div>
    </div>
  </section>

  <section v-else-if="section === 'qiniu'" class="vg-card">
    <div class="vg-card__head">
      <span class="vg-card__title"><Cloud :size="16" /> {{ t('settings.sections.qiniu.label') }} <small>{{ t('settings.qiniu.subtitle') }}</small></span>
    </div>
    <div class="vg-form-grid">
      <div class="vg-field">
        <label>{{ t('settings.qiniu.fields.accessKey') }}</label>
        <div class="vg-row set-secret">
          <input v-model="modelCredentials.qiniuAccessKey" class="vg-input" :type="modelSecretType('qiniuAccessKey')" />
          <button class="vg-btn vg-btn--sm" type="button" @click="toggleModelSecret('qiniuAccessKey')">
            {{ modelVisibleSecrets.qiniuAccessKey ? t('settings.common.hide') : t('settings.common.show') }}
          </button>
        </div>
      </div>
      <div class="vg-field">
        <label>{{ t('settings.qiniu.fields.secretKey') }}</label>
        <div class="vg-row set-secret">
          <input v-model="modelCredentials.qiniuSecretKey" class="vg-input" :type="modelSecretType('qiniuSecretKey')" />
          <button class="vg-btn vg-btn--sm" type="button" @click="toggleModelSecret('qiniuSecretKey')">
            {{ modelVisibleSecrets.qiniuSecretKey ? t('settings.common.hide') : t('settings.common.show') }}
          </button>
        </div>
      </div>
      <div class="vg-field"><label>{{ t('settings.qiniu.fields.bucket') }}</label><input v-model="modelCredentials.qiniuBucket" class="vg-input" /></div>
      <div class="vg-field"><label>{{ t('settings.qiniu.fields.domain') }}</label><input v-model="modelCredentials.qiniuDomain" class="vg-input" /></div>
      <div class="vg-field"><label>{{ t('settings.qiniu.fields.uploadHost') }}</label><input v-model="modelCredentials.qiniuUploadHost" class="vg-input" /></div>
      <div class="vg-field"><label>{{ t('settings.qiniu.fields.prefix') }}</label><input v-model="modelCredentials.qiniuPrefix" class="vg-input" /></div>
    </div>
  </section>
</template>

<style scoped>
/* 一行一项：左边是什么，右边填什么 */
.set-row { display: grid; grid-template-columns: 18px minmax(140px, 200px) minmax(0, 1fr); gap: 12px; align-items: center; padding: 14px 18px; border-top: 1px solid var(--km-line); }
.set-row > svg { color: var(--km-brand-text); }
.set-row h3 { margin: 0; color: var(--km-text); font-size: 14px; font-weight: 600; line-height: 22px; }
.set-row p { margin: 0; color: var(--km-muted); font-size: 12px; line-height: 18px; }
.set-row__fields { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 14px; }
.set-row__fields > * { grid-column: span 3; }
.set-row__fields:has(.set-row__short) > * { grid-column: span 2; }
.set-secret { flex-wrap: nowrap; }
.set-secret .vg-input { flex: 1; min-width: 0; }
@media (max-width: 1100px) {
  .set-row { grid-template-columns: 18px minmax(0, 1fr); }
  .set-row__fields { grid-column: 2; }
}
@media (max-width: 640px) { .set-row .set-row__fields > * { grid-column: 1 / -1; } }
</style>
