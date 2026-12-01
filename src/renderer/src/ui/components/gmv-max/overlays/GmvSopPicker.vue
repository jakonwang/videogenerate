<script lang="ts">
// SOP picker overlay. State and handlers come from the page via provide/inject (see workspaceContext).
import { defineComponent } from "vue";
import { X, Search, Package, Store, Activity, ShieldCheck, ChevronRight, Copy } from "lucide-vue-next";
import { useGmvWorkspace } from "../pages/workspaceContext";

export default defineComponent({
  name: "GmvSopPicker",
  components: { X, Search, Package, Store, Activity, ShieldCheck, ChevronRight, Copy },
  setup() {
    return useGmvWorkspace();
  },
});
</script>

<template>
<Teleport to="body">
  <div
    v-if="sopPickerOpen"
    class="gmv-sop-picker-overlay"
    data-testid="gmv-sop-picker-overlay"
    @click.self="closeSopPicker"
    @wheel.stop
  >
    <section
      ref="sopPickerDialog"
      class="gmv-sop-picker"
      data-testid="gmv-sop-picker"
      role="dialog"
      aria-modal="true"
      :aria-label="t('gmvMaxSopUi.pickerTitle')"
      tabindex="-1"
      @keydown="trapSopPickerFocus"
    >
      <header>
        <div class="gmv-sop-picker__heading">
          <span>{{ t("gmvMaxSopUi.pickerEyebrow") }}</span>
          <h2>{{ t("gmvMaxSopUi.pickerTitle") }}</h2>
          <p>{{ t("gmvMaxSopUi.pickerHint") }}</p>
        </div>
        <div class="gmv-sop-picker__header-side">
          <div class="gmv-sop-picker__summary">
            <span
              ><strong>{{
                sopWorkspace.autoOnboarding.managedCampaigns
              }}</strong
              >{{ t("gmvMaxSopOnboarding.managed") }}</span
            ><span
              ><strong>{{
                sopWorkspace.autoOnboarding.automaticInstances
              }}</strong
              >{{ t("gmvMaxSopOnboarding.autoStarted") }}</span
            ><span
              ><strong>{{
                sopWorkspace.autoOnboarding.waitingForSalesData
              }}</strong
              >{{ t("gmvMaxSopOnboarding.waitingData") }}</span
            >
          </div>
          <button
            type="button"
            class="gmv-icon-button"
            :title="t('common.cancel')"
            @click="closeSopPicker"
          >
            <X />
          </button>
        </div>
      </header>
      <div class="gmv-sop-picker__toolbar">
        <label
          ><Search /><input
            ref="sopPickerSearch"
            v-model="sopPickerQuery"
            type="search"
            :placeholder="t('gmvMaxSopUi.pickerSearch')" /></label
        ><select
          v-model="sopPickerStore"
          :aria-label="t('gmvMaxSopUi.storeFilter')"
        >
          <option value="all">{{ t("gmvMaxSopUi.allStores") }}</option>
          <option
            v-for="store in sopPickerStores"
            :key="store"
            :value="store"
          >
            {{ store }}
          </option></select
        ><span
          >{{ filteredSopInstances.length }}
          {{ t("gmvMaxSopUi.objectsUnit") }}</span
        >
      </div>
      <div v-if="filteredSopInstances.length" class="gmv-sop-picker__list">
        <article
          v-for="item in filteredSopInstances"
          :key="item.id"
          :data-sop-instance-id="item.id"
          :class="{ 'is-selected': item.id === selectedSopId }"
        >
          <button
            type="button"
            class="gmv-sop-picker__item"
            @click="selectSopInstance(item.id)"
          >
            <span class="gmv-sop-picker__image"
              ><Package /><img
                v-if="item.productImageUrl"
                :src="item.productImageUrl"
                :alt="
                  item.productName || item.productId || item.campaignName
                "
                loading="lazy"
                @error="hideBrokenSopImage"
            /></span>
            <span class="gmv-sop-picker__identity"
              ><span
                ><i>{{
                  t(`gmvMaxMature.tracks.${item.track || "new_product"}`)
                }}</i
                ><i v-if="item.id === selectedSopId" class="is-selected">{{
                  t("gmvMaxSopUi.currentlySelected")
                }}</i></span
              ><strong
                :title="
                  item.productName ||
                  item.productId ||
                  t('gmvMaxSop.liveScope')
                "
                >{{
                  item.productName ||
                  item.productId ||
                  t("gmvMaxSop.liveScope")
                }}</strong
              ><small
                >{{ t("gmvMaxSopUi.productIdLabel") }}
                {{ item.productId || t("gmvMaxSopUi.notAvailable") }}</small
              ></span
            >
            <span class="gmv-sop-picker__campaign">
              <small>{{ t("gmvMaxSopUi.campaignLabel") }}</small>
              <strong :title="item.campaignName">{{
                item.campaignName
              }}</strong>
              <span class="gmv-sop-picker__meta">
                <i class="is-store"
                  ><Store /><span
                    ><small>{{ t("gmvMaxAdvanced.fields.store") }}</small
                    ><b>{{ item.storeName }}</b></span
                  ></i
                >
                <i
                  :class="
                    sopPickerOperationTone(item.campaignOperationStatus)
                  "
                  ><Activity /><span
                    ><small
                      >{{ t("gmvMax.fields.campaign") }}
                      {{ t("gmvMax.fields.status") }}</small
                    ><b>{{
                      operationStatusLabel(item.campaignOperationStatus)
                    }}</b></span
                  ></i
                >
                <i :class="sopPickerStatusTone(item.status)"
                  ><ShieldCheck /><span
                    ><small>SOP {{ t("gmvMax.fields.status") }}</small
                    ><b>{{ t(`gmvMaxSop.status.${item.status}`) }}</b></span
                  ></i
                >
              </span>
            </span>
            <ChevronRight />
          </button>
          <button
            v-if="item.productId"
            type="button"
            class="gmv-sop-picker__copy"
            :title="t('gmvMaxSopUi.copyProductId')"
            @click="copySopIdentifier(item.productId)"
          >
            <Copy />
          </button>
        </article>
      </div>
      <div v-else class="gmv-sop-picker__empty">
        <Search /><strong>{{ t("gmvMaxSopUi.noMatchingObjects") }}</strong
        ><small>{{ t("gmvMaxSopUi.noMatchingObjectsHint") }}</small>
      </div>
    </section>
  </div>
</Teleport>
</template>
