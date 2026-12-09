<script setup lang="ts">
import { ref, watch } from 'vue'
import { KeyRound, X } from 'lucide-vue-next'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: []; saved: [] }>()

const appId = ref('')
const appSecret = ref('')
const secretSet = ref(false)
const busy = ref(false)
const error = ref('')

watch(() => props.open, async (open) => {
  if (!open) return
  error.value = ''
  appSecret.value = ''
  const settings = await window.api.sourcingPick.getSettings()
  appId.value = settings.feishuAppId
  secretSet.value = settings.feishuAppSecretSet
})

async function save() {
  if (!appId.value.trim() || (!appSecret.value.trim() && !secretSet.value)) {
    error.value = '请填写 App ID 和 App Secret'
    return
  }
  busy.value = true
  try {
    await window.api.sourcingPick.saveSettings({ feishuAppId: appId.value, feishuAppSecret: appSecret.value || undefined })
    emit('saved')
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope prd-backdrop" @click.self="!busy && emit('close')">
      <div class="prd-dialog" role="dialog" aria-modal="true" data-testid="sp-feishu-dialog">
        <div class="prd-dialog__head">
          <div class="prd-dialog__title">
            <span class="prd-dialog__title-icon"><KeyRound :size="19" /></span>
            <div>
              <h2>飞书应用</h2>
              <p>用飞书自建应用读取多维表格、回写「数量」「是否购买」，比在网页上一条条点快得多。只需设置一次。</p>
            </div>
          </div>
          <button class="prd-icon-btn" :disabled="busy" aria-label="关闭" @click="emit('close')"><X :size="16" /></button>
        </div>
        <div class="prd-dialog__body" style="display: flex; flex-direction: column; gap: 12px; padding: 16px 24px">
          <ol style="margin: 0; padding-left: 18px; line-height: 1.8; color: var(--theme-text-secondary); font-size: 12.5px">
            <li>打开 open.feishu.cn →「开发者后台」→「创建企业自建应用」</li>
            <li>「权限管理」开通：查看、评论、编辑和管理多维表格；下载云文档中的图片和附件 → 发布版本</li>
            <li>在要挑的多维表格右上角「…」→「更多」→「添加文档应用」，加上这个应用</li>
            <li>把应用「凭证与基础信息」里的 App ID、App Secret 填到下面</li>
          </ol>
          <label class="prd-field">
            <span>App ID</span>
            <input v-model="appId" class="prd-input" placeholder="cli_xxxxxxxx" />
          </label>
          <label class="prd-field">
            <span>App Secret</span>
            <input v-model="appSecret" class="prd-input" type="password" :placeholder="secretSet ? '已保存（不改就留空）' : '粘贴 App Secret'" />
          </label>
          <div v-if="error" style="color: var(--theme-danger-text, #f87171); font-size: 12.5px">{{ error }}</div>
        </div>
        <div class="prd-dialog__foot">
          <div class="prd-dialog__foot-actions">
            <button class="prd-btn prd-btn--outline" :disabled="busy" @click="emit('close')">取消</button>
            <button class="prd-btn prd-btn--primary" :disabled="busy" @click="save">{{ busy ? '保存中…' : '保存' }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
