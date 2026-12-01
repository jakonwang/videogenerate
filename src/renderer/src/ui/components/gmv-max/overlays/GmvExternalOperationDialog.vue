<script lang="ts">
// External operation (seller center) checklist dialog. State and handlers come from the page via provide/inject (see workspaceContext).
import { defineComponent } from "vue";
import { X, ShieldAlert, ExternalLink, Copy, Upload, LockKeyhole, Check } from "lucide-vue-next";
import { useGmvWorkspace } from "../pages/workspaceContext";

export default defineComponent({
  name: "GmvExternalOperationDialog",
  components: { X, ShieldAlert, ExternalLink, Copy, Upload, LockKeyhole, Check },
  setup() {
    return useGmvWorkspace();
  },
});
</script>

<template>
<Teleport to="body">
  <div
    v-if="externalOperationIssue"
    class="gmv-external-operation-overlay"
    data-testid="gmv-external-operation-overlay"
    @click.self="closeExternalOperation"
  >
    <section
      class="gmv-external-operation"
      role="dialog"
      aria-modal="true"
      :aria-label="issueText(externalOperationIssue, 'title')"
    >
      <header>
        <div>
          <span>{{ t("gmvMaxIssueResolutions.externalEyebrow") }}</span>
          <h2>{{ issueText(externalOperationIssue, "title") }}</h2>
          <p>
            {{
              selectedSop?.productName ||
              selectedSop?.productId ||
              t("gmvMaxSop.liveScope")
            }}
            / {{ selectedSop?.campaignName }}
          </p>
        </div>
        <button
          class="gmv-icon-button"
          :disabled="!!busyAction"
          @click="closeExternalOperation"
        >
          <X />
        </button>
      </header>
      <div class="gmv-external-operation__solution">
        <ShieldAlert />
        <div>
          <strong>{{
            issueText(externalOperationIssue, "solution")
          }}</strong
          ><span>{{
            issueText(externalOperationIssue, "completion")
          }}</span>
        </div>
      </div>
      <ol>
        <li v-for="step in externalOperationIssue.steps" :key="step">
          {{ t(`gmvMaxIssueResolutions.steps.${step}`) }}
        </li>
      </ol>
      <div class="gmv-external-operation__tools">
        <button
          class="gmv-button gmv-button--secondary"
          @click="openSellerCenter"
        >
          <ExternalLink class="gmv-icon" />{{
            t("gmvMaxIssueResolutions.openSellerCenter")
          }}</button
        ><button
          class="gmv-button gmv-button--ghost"
          @click="copyExternalChecklist"
        >
          <Copy class="gmv-icon" />{{
            t("gmvMaxIssueResolutions.copyChecklist")
          }}
        </button>
      </div>
      <div class="gmv-external-operation__form">
        <label
          ><span>{{ t("gmvMaxIssueResolutions.operationDate") }}</span
          ><input v-model="externalOperationDraft.startedDate" type="date"
        /></label>
        <label
          ><span>{{ t("gmvMaxIssueResolutions.actualValue") }}</span
          ><input
            v-model="externalOperationDraft.actualValue"
            data-testid="gmv-external-actual-value"
            :placeholder="
              externalOperationIssue.targetValue ||
              t('gmvMaxSopUi.notAvailable')
            "
        /></label>
        <label class="is-wide"
          ><span>{{ t("gmvMaxIssueResolutions.evidenceNote") }}</span
          ><textarea
            v-model="externalOperationDraft.evidenceNote"
            data-testid="gmv-external-evidence"
            :placeholder="t('gmvMaxIssueResolutions.evidencePlaceholder')"
          ></textarea>
        </label>
        <div class="gmv-evidence-picker is-wide">
          <span>{{ t("gmvMaxOperations.evidenceImage") }}</span>
          <div>
            <img
              v-if="externalOperationDraft.evidenceAttachment"
              :src="
                evidencePreview(
                  externalOperationDraft.evidenceAttachment.path,
                )
              "
              alt="evidence"
            /><button
              class="gmv-button gmv-button--secondary"
              type="button"
              @click="selectExternalEvidence"
            >
              <Upload class="gmv-icon" />{{
                t("gmvMaxOperations.chooseImage")
              }}</button
            ><small v-if="externalOperationDraft.evidenceAttachment">{{
              externalOperationDraft.evidenceAttachment.name
            }}</small>
          </div>
        </div>
      </div>
      <footer>
        <span
          ><LockKeyhole />{{
            externalOperationIssue.code === "external_verification_pending"
              ? t("gmvMaxOperations.verificationHint")
              : t("gmvMaxOperations.pendingHint")
          }}</span
        >
        <div>
          <button
            class="gmv-button gmv-button--secondary"
            :disabled="!!busyAction"
            @click="closeExternalOperation"
          >
            {{ t("common.cancel") }}</button
          ><button
            class="gmv-button gmv-button--primary"
            data-testid="gmv-external-submit"
            :disabled="
              !!busyAction ||
              !externalOperationDraft.actualValue.trim() ||
              !externalOperationDraft.evidenceNote.trim()
            "
            @click="submitExternalOperation"
          >
            <Check class="gmv-icon" />{{
              externalOperationIssue.code ===
              "external_verification_pending"
                ? t("gmvMaxOperations.confirmVerification")
                : t("gmvMaxOperations.submitEvidence")
            }}
          </button>
        </div>
      </footer>
    </section>
  </div>
</Teleport>
</template>
