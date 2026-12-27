<script lang="ts">
// Sync progress / failure panel. State and handlers come from the page via provide/inject (see workspaceContext).
import { defineComponent } from "vue";
import { isOwner } from "@/lib/teamAccess";
import { Check, X, Activity, ChevronRight, RotateCcw, Clock3, ShieldAlert, Link2, LockKeyhole } from "lucide-vue-next";
import { useGmvWorkspace } from "../pages/workspaceContext";

export default defineComponent({
  name: "GmvSyncStatus",
  methods: { isOwner },
  components: { Check, X, Activity, ChevronRight, RotateCcw, Clock3, ShieldAlert, Link2, LockKeyhole },
  setup() {
    return useGmvWorkspace();
  },
});
</script>

<template>
<Teleport to="body">
  <div
    v-if="syncProgress"
    class="gmv-sync-status"
    data-testid="gmv-sync-progress-overlay"
  >
    <button
      class="gmv-sync-status__main"
      type="button"
      data-testid="gmv-sync-progress-dialog"
      :aria-label="syncProgressTitle"
      @click="syncDetailsOpen = true"
    >
      <span
        :class="[
          'gmv-sync-status__signal',
          {
            'is-complete': syncProgress.status === 'completed',
            'is-failed': syncNeedsRecovery,
          },
        ]"
      >
        <Check v-if="syncProgress.status === 'completed'" />
        <X v-else-if="syncNeedsRecovery" />
        <Activity v-else />
      </span>
      <span class="gmv-sync-status__copy"
        ><strong>{{ syncProgressTitle }}</strong
        ><small>{{ syncProgressDescription }}</small></span
      >
      <span class="gmv-sync-status__progress"
        ><b>{{ syncVisibleProgress }}%</b
        ><i
          ><em
            :class="{
              'is-failed': syncNeedsRecovery,
              'is-running': syncProgress.status === 'running',
            }"
            :style="{ width: `${syncVisibleProgress}%` }"
          ></em></i
      ></span>
      <ChevronRight class="gmv-icon" />
    </button>
    <button
      v-if="syncNeedsRecovery"
      class="gmv-sync-status__retry"
      type="button"
      :title="t('gmvMaxSop.actions.retry')"
      @click="retrySync"
    >
      <RotateCcw class="gmv-icon" />
    </button>
  </div>
  <div
    v-if="syncDetailsOpen && syncProgress"
    class="gmv-sync-detail-backdrop"
    data-testid="gmv-sync-detail-backdrop"
    @click.self="syncDetailsOpen = false"
  >
    <aside
      ref="syncProgressDialog"
      class="gmv-sync-detail"
      role="dialog"
      aria-modal="true"
      :aria-label="syncProgressTitle"
    >
      <header>
        <div>
          <span>{{ t("gmvMaxSyncProgress.eyebrow") }}</span>
          <h2>{{ syncProgressTitle }}</h2>
          <p>{{ syncProgressDescription }}</p>
        </div>
        <button
          class="gmv-icon-button"
          type="button"
          :title="t('common.cancel')"
          @click="syncDetailsOpen = false"
        >
          <X />
        </button>
      </header>
      <div class="gmv-sync-detail__body">
        <div class="gmv-sync-detail__percent">
          <strong>{{ syncVisibleProgress }}%</strong
          ><span>{{
            syncProgress.message || syncProgressDescription
          }}</span>
        </div>
        <div
          class="gmv-sync-dialog__track"
          role="progressbar"
          :aria-valuenow="syncVisibleProgress"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <span
            :class="{
              'is-failed': syncNeedsRecovery,
              'is-running': syncProgress.status === 'running',
            }"
            :style="{ width: `${syncVisibleProgress}%` }"
          ></span>
        </div>
        <div class="gmv-sync-dialog__steps">
          <div
            v-for="(step, index) in syncProgressSteps"
            :key="step"
            :class="syncStepClass(index)"
          >
            <span
              ><Check v-if="syncStepClass(index) === 'is-complete'" /><X
                v-else-if="syncStepClass(index) === 'is-failed'" /><Clock3
                v-else
            /></span>
            <div>
              <small>{{ String(index + 1).padStart(2, "0") }}</small
              ><strong>{{ step }}</strong>
            </div>
          </div>
        </div>
        <div v-if="syncNeedsRecovery" class="gmv-sync-dialog__error">
          <ShieldAlert /><span>{{ syncProgress.error ? readableError(syncProgress.error) : errorText }}</span>
          <button
            v-if="AUTH_EXPIRED_PATTERN.test(String(syncProgress.error || '')) && isOwner()"
            type="button"
            class="gmv-button gmv-button--primary"
            data-testid="gmv-sync-reauthorize"
            :disabled="!!busyAction"
            @click="reauthorize"
          >
            <Link2 class="gmv-icon" />{{ t("gmvV2.auth.reauthorize") }}
          </button>
        </div>
        <dl class="gmv-sync-detail__meta">
          <div>
            <dt>{{ t("gmvMaxSyncProgress.currentObject") }}</dt>
            <dd>
              {{ syncProgress.message || t("gmvMaxSopUi.notAvailable") }}
            </dd>
          </div>
          <div>
            <dt>{{ t("gmvMaxSyncProgress.lastUpdated") }}</dt>
            <dd>{{ formatDate(syncProgress.updatedAt) }}</dd>
          </div>
          <div>
            <dt>{{ t("gmvMaxSyncProgress.jobId") }}</dt>
            <dd>
              {{ syncProgress.jobId || t("gmvMaxSopUi.notAvailable") }}
            </dd>
          </div>
        </dl>
      </div>
      <footer>
        <span
          ><LockKeyhole />{{
            syncNeedsRecovery
              ? t("gmvMaxSyncProgress.failedAccess")
              : t("gmvMaxSyncProgress.backgroundHint")
          }}</span
        >
        <div>
          <button
            v-if="syncNeedsRecovery"
            class="gmv-button gmv-button--secondary"
            @click="dismissSyncFailure"
          >
            {{ t("gmvMaxSyncProgress.dismiss") }}</button
          ><button
            v-if="syncNeedsRecovery"
            class="gmv-button gmv-button--primary"
            @click="retrySync"
          >
            <RotateCcw class="gmv-icon" />{{ t("gmvMaxSop.actions.retry") }}
          </button>
        </div>
      </footer>
    </aside>
  </div>
</Teleport>
</template>
