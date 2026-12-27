<script setup lang="ts">
/** 成员直接打开没权限的页面时显示 */
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { Lock } from 'lucide-vue-next'
import type { PageDenied } from '@/lib/teamAccess'
import { deniedText, tt } from '@/lib/teamText'

const props = defineProps<{ denied: PageDenied }>()
const router = useRouter()
const title = computed(() => deniedText(props.denied))
</script>

<template>
  <main class="vg-scope vg-page team-denied" data-testid="team-denied">
    <div class="vg-empty">
      <span class="vg-empty__icon"><Lock :size="22" /></span>
      <h3>{{ title }}</h3>
      <p>{{ tt(denied.kind === 'owner' ? 'need.ownerHint' : denied.kind === 'shops' ? 'need.shopsHint' : 'need.hint') }}</p>
      <button type="button" class="vg-btn" @click="router.push('/')">{{ tt('need.home') }}</button>
    </div>
  </main>
</template>

<style scoped>
.team-denied { display: grid; place-items: center; min-height: 60vh; }
</style>
