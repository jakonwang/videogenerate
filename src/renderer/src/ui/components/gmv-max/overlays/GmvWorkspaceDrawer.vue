<script lang="ts">
// Side drawer for policies, campaign workspace, recommendations, stores, rules and product costs. State and handlers come from the page via provide/inject (see workspaceContext).
import { defineComponent } from "vue";
import { vNeed } from "@/lib/teamNeed";
import { isOwner } from "@/lib/teamAccess";
import { X, Film, CircleDollarSign, Pencil, SlidersHorizontal, ChevronRight, Save, ShieldAlert, Plus, Trash2, RotateCcw, Store, Clock3 } from "lucide-vue-next";
import { useGmvWorkspace } from "../pages/workspaceContext";

export default defineComponent({
  name: "GmvWorkspaceDrawer",
  directives: { need: vNeed },
  methods: { isOwner },
  components: { X, Film, CircleDollarSign, Pencil, SlidersHorizontal, ChevronRight, Save, ShieldAlert, Plus, Trash2, RotateCcw, Store, Clock3 },
  setup() {
    return useGmvWorkspace();
  },
});
</script>

<template>
<Teleport to="body">
  <div
    v-if="drawer.kind"
    class="gmv-drawer-backdrop"
    data-testid="gmv-drawer-backdrop"
    @click.self="closeDrawer"
  >
    <aside
      :class="['gmv-drawer', { 'is-wide': drawer.kind === 'campaign' }]"
      data-testid="gmv-drawer"
    >
      <header>
        <div>
          <h2>
            {{
              drawer.kind === "campaign"
                ? campaignWorkspace?.campaign.name
                : drawer.kind === "campaignRecommendations"
                  ? t("gmvMaxCampaignRecommendations.title")
                  : drawer.kind === "policy"
                    ? selectedPolicyCampaign?.name
                    : drawer.kind === "rule"
                      ? t("gmvMaxConsole.ruleEditor")
                      : drawer.kind === "product"
                        ? t("gmvMaxConsole.productEditor")
                        : drawer.kind === "store"
                          ? t("gmvProfit.storeDrawerTitle")
                          : t("gmvMaxConsole.actionDetail")
            }}
          </h2>
        </div>
        <button class="gmv-icon-button" @click="closeDrawer">
          <X class="gmv-icon" />
        </button>
      </header>

      <div
        v-if="drawer.kind === 'campaign'"
        class="gmv-drawer__body gmv-campaign-workspace"
        data-testid="gmv-campaign-workspace"
      >
        <div v-if="campaignWorkspaceLoading" class="gmv-empty">
          {{ t("gmvMaxData.loadingPage") }}
        </div>
        <template v-else-if="campaignWorkspace">
          <div class="gmv-workspace-identity">
            <div>
              <span
                :class="[
                  'gmv-status',
                  statusClass(campaignWorkspace.campaign.operationStatus),
                ]"
                >{{
                  operationStatusLabel(
                    campaignWorkspace.campaign.operationStatus,
                  )
                }}</span
              ><strong>{{
                campaignWorkspace.binding?.storeName ||
                campaignWorkspace.campaign.storeId
              }}</strong
              ><small
                >{{ campaignWorkspace.binding?.advertiserName }} /
                {{ campaignWorkspace.campaign.campaignType }}</small
              >
            </div>
            <div class="gmv-row__actions">
              <button
                class="gmv-button gmv-button--secondary"
                @click="
                  openCampaignCreatives(campaignWorkspace.campaign.id);
                  closeDrawer();
                "
              >
                <Film class="gmv-icon" />{{
                  t("gmvMaxCampaignLinks.creatives")
                }}</button
              ><button
                class="gmv-button gmv-button--secondary"
                @click="
                  openCampaignProducts(campaignWorkspace.campaign.id);
                  closeDrawer();
                "
              >
                <CircleDollarSign class="gmv-icon" />{{
                  t("gmvMaxCampaignLinks.products")
                }}
              </button>
            </div>
          </div>
          <div class="gmv-workspace-tabs">
            <button
              v-for="tab in campaignWorkspaceTabs"
              :key="tab"
              :class="{ 'is-active': campaignWorkspaceTab === tab }"
              @click="campaignWorkspaceTab = tab"
            >
              {{ t(`gmvMaxCampaignWorkspace.tabs.${tab}`) }}
            </button>
          </div>
          <section
            v-if="campaignWorkspaceTab === 'overview'"
            class="gmv-workspace-pane"
          >
            <div class="gmv-workspace-kpis">
              <article>
                <span>{{ t("gmvMaxConsole.spend") }}</span
                ><strong>{{
                  formatCny(
                    campaignWorkspaceSummary.cost,
                    campaignWorkspace.campaign.storeId,
                  )
                }}</strong>
              </article>
              <article>
                <span>{{ t("gmvMaxConsole.grossRevenue") }}</span
                ><strong>{{
                  formatCny(
                    campaignWorkspaceSummary.revenue,
                    campaignWorkspace.campaign.storeId,
                  )
                }}</strong>
              </article>
              <article>
                <span>{{ t("gmvMax.fields.orders") }}</span
                ><strong>{{
                  formatInteger(campaignWorkspaceSummary.orders)
                }}</strong>
              </article>
              <article>
                <span>ROI</span
                ><strong>{{
                  campaignWorkspaceSummary.cost
                    ? formatRoi(
                        campaignWorkspaceSummary.revenue /
                          campaignWorkspaceSummary.cost,
                      )
                    : "-"
                }}</strong>
              </article>
              <article>
                <span>{{ t("gmvMaxConsole.pacing") }}</span
                ><strong>{{
                  campaignWorkspace.pacing
                    ? percentage(campaignWorkspace.pacing.actualSpendRatio)
                    : "-"
                }}</strong>
              </article>
              <article>
                <span>{{ t("gmvMaxLearning.profitFloor") }}</span
                ><strong>{{
                  formatRoi(campaignWorkspace.profitGuard.effectiveRoiFloor)
                }}</strong>
              </article>
            </div>
            <div class="gmv-workspace-grid">
              <article>
                <h3>{{ t("gmvMaxCampaignWorkspace.profitGuard") }}</h3>
                <dl class="gmv-details">
                  <div>
                    <dt>{{ t("gmvMaxProfitCoverage.label") }}</dt>
                    <dd>
                      {{
                        formatPercent(
                          campaignWorkspace.profitGuard
                            .productCoveragePercent ??
                            (campaignWorkspace.profitGuard.complete
                              ? 100
                              : 0),
                          true,
                        )
                      }}
                    </dd>
                  </div>
                  <div>
                    <dt>{{ t("gmvMaxCampaignWorkspace.breakEvenRoi") }}</dt>
                    <dd>
                      {{
                        campaignWorkspace.settlementBreakEven
                          ? formatRoi(campaignWorkspace.settlementBreakEven)
                          : `${Number(campaignWorkspace.profitGuard.breakEvenRoi) > 0 ? "≈" : ""}${formatRoi(campaignWorkspace.profitGuard.breakEvenRoi)}`
                      }}
                    </dd>
                  </div>
                  <div>
                    <dt>{{ t("gmvMaxLearning.profitFloor") }}</dt>
                    <dd>
                      {{
                        formatRoi(
                          campaignWorkspace.profitGuard.effectiveRoiFloor,
                        )
                      }}
                    </dd>
                  </div>
                </dl>
              </article>
              <article>
                <h3>{{ t("gmvMaxCampaignWorkspace.learning") }}</h3>
                <dl class="gmv-details">
                  <div>
                    <dt>{{ t("gmvMaxLearning.stage") }}</dt>
                    <dd>
                      {{
                        campaignWorkspace.learning
                          ? t(
                              `gmvMaxLearning.stages.${campaignWorkspace.learning.stage}`,
                            )
                          : "-"
                      }}
                    </dd>
                  </div>
                  <div>
                    <dt>{{ t("gmvMaxLearning.score") }}</dt>
                    <dd>
                      {{
                        campaignWorkspace.learning
                          ? formatInteger(campaignWorkspace.learning.score)
                          : "-"
                      }}
                    </dd>
                  </div>
                  <div>
                    <dt>{{ t("gmvMaxLearning.creativeProof") }}</dt>
                    <dd>
                      {{
                        formatInteger(
                          campaignWorkspace.learning
                            ?.winningCreativeCount ?? 0,
                        )
                      }}
                    </dd>
                  </div>
                </dl>
              </article>
            </div>
          </section>
          <section
            v-else-if="campaignWorkspaceTab === 'creatives'"
            class="gmv-workspace-pane"
          >
            <div class="gmv-workspace-summary">
              <span
                >{{ formatInteger(campaignWorkspace.creative.total) }}
                {{ t("gmvMaxConsole.posts") }}</span
              ><strong
                >ROI
                {{
                  formatRoi(campaignWorkspace.creative.summary.roi)
                }}</strong
              >
            </div>
            <div class="gmv-workspace-experiment">
              <div>
                <span>{{ t("gmvMaxCreativeExperiment.activePool") }}</span
                ><strong
                  >{{
                    campaignWorkspace.creativeExperiment.activeCreativeCount
                  }}
                  /
                  {{
                    campaignWorkspace.creativeExperiment.targetPoolSize
                  }}</strong
                >
              </div>
              <div>
                <span>{{
                  t("gmvMaxCreativeExperiment.explorationBudget")
                }}</span
                ><strong>{{
                  formatCny(
                    campaignWorkspace.creativeExperiment.explorationBudget,
                    campaignWorkspace.campaign.storeId,
                  )
                }}</strong>
              </div>
              <div>
                <span>{{
                  t("gmvMaxCreativeExperiment.candidateSupply")
                }}</span
                ><strong>{{
                  formatInteger(
                    campaignWorkspace.creativeExperiment
                      .availableCandidateCount,
                  )
                }}</strong>
              </div>
              <div>
                <span>{{ t("gmvMaxCreativeExperiment.state") }}</span
                ><strong>{{
                  t(
                    `gmvMaxCreativeExperiment.states.${campaignWorkspace.creativeExperiment.state}`,
                  )
                }}</strong>
              </div>
            </div>
            <div
              v-if="campaignWorkspace.creativeOutcomes.length"
              class="gmv-outcome-rail gmv-outcome-rail--workspace"
            >
              <article
                v-for="item in campaignWorkspace.creativeOutcomes.slice(
                  0,
                  3,
                )"
                :key="item.id"
              >
                <span
                  :class="[
                    'gmv-status',
                    item.successful ? 'is-success' : 'is-warning',
                  ]"
                  >{{ item.operation }}</span
                ><strong
                  :title="`${item.comparisonCreativeId || '-'} > ${item.primaryCreativeId || '-'}`"
                  >{{ item.comparisonCreativeId || "-" }} &gt;
                  {{ item.primaryCreativeId || "-" }}</strong
                ><small>{{
                  formatPercent(item.profitDeltaPercent, true)
                }}</small>
              </article>
            </div>
            <div class="gmv-table-wrap">
              <table class="gmv-table gmv-table--workspace">
                <thead>
                  <tr>
                    <th>{{ t("gmvMaxConsole.post") }}</th>
                    <th>{{ t("gmvMaxConsole.creator") }}</th>
                    <th>{{ t("gmvMaxConsole.grossRevenue") }}</th>
                    <th>{{ t("gmvMaxConsole.spend") }}</th>
                    <th>{{ t("gmvMax.fields.orders") }}</th>
                    <th>ROI</th>
                    <th>CTR</th>
                    <th>6s</th>
                    <th>{{ t("gmvMaxIntelligence.creativeState") }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="item in campaignWorkspace.creative.items"
                    :key="item.id"
                  >
                    <td>
                      <strong>{{
                        item.creativeName || item.creativeId
                      }}</strong
                      ><small>{{ item.creativeId }}</small>
                    </td>
                    <td>
                      {{ item.creatorName
                      }}<small>{{ item.productName }}</small>
                    </td>
                    <td>
                      {{ formatCny(item.grossRevenue, item.storeId) }}
                    </td>
                    <td>{{ formatCny(item.cost, item.storeId) }}</td>
                    <td>{{ formatInteger(item.orders) }}</td>
                    <td>{{ formatRoi(item.roi) }}</td>
                    <td>{{ formatPercent(item.ctr) }}</td>
                    <td>{{ formatPercent(item.playDepth) }}</td>
                    <td>
                      <span
                        :class="[
                          'gmv-intelligence-state',
                          `is-${item.intelligenceState}`,
                        ]"
                        >{{
                          t(
                            `gmvMaxIntelligence.creativeStates.${item.intelligenceState}`,
                          )
                        }}</span
                      >
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
          <section
            v-else-if="campaignWorkspaceTab === 'products'"
            class="gmv-workspace-pane"
          >
            <div class="gmv-workspace-summary">
              <span
                >{{ formatInteger(campaignWorkspace.products.total) }}
                {{ t("gmvMaxAdvanced.fields.product") }}</span
              ><strong
                >{{ formatInteger(campaignWorkspace.productCosts.total) }}
                {{ t("gmvMaxCampaignWorkspace.costOverrides") }}</strong
              >
            </div>
            <div class="gmv-table-wrap">
              <table class="gmv-table gmv-table--workspace">
                <thead>
                  <tr>
                    <th>{{ t("gmvMaxProductLab.product") }}</th>
                    <th>{{ t("gmvMaxProductLab.stage") }}</th>
                    <th>{{ t("gmvMaxConsole.spend") }}</th>
                    <th>{{ t("gmvMaxConsole.grossRevenue") }}</th>
                    <th>ROI</th>
                    <th>{{ t("gmvMaxLearning.profitFloor") }}</th>
                    <th>{{ t("gmvMaxProductLab.profit") }}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="item in campaignWorkspace.products.items"
                    :key="item.id"
                  >
                    <td>
                      <strong>{{
                        item.productName || item.productId
                      }}</strong
                      ><small>{{ item.productId }}</small>
                    </td>
                    <td>
                      <span
                        :class="[
                          'gmv-status',
                          productStateClass(item.state),
                        ]"
                        >{{
                          t(`gmvMaxProductLab.states.${item.state}`)
                        }}</span
                      >
                    </td>
                    <td>{{ formatCny(item.spend, item.storeId) }}</td>
                    <td>
                      {{ formatCny(item.grossRevenue, item.storeId) }}
                    </td>
                    <td>{{ formatRoi(item.roi) }}</td>
                    <td>{{ formatRoi(item.profitFloor) }}</td>
                    <td
                      :class="
                        metricNumber(item.estimatedProfit) >= 0
                          ? 'is-positive'
                          : 'is-negative'
                      "
                    >
                      {{
                        item.profitEstimateAvailable
                          ? formatCny(item.estimatedProfit, item.storeId)
                          : "-"
                      }}
                    </td>
                    <td>
                      <button :title="t('uiHint.edit')" :aria-label="t('uiHint.edit')"
                        class="gmv-icon-button"
                        @click="openProductInsight(item)"
                      >
                        <Pencil class="gmv-icon" />
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
          <section v-else class="gmv-workspace-pane">
            <div class="gmv-workspace-grid">
              <article>
                <h3>{{ t("gmvMaxConsole.executionMode") }}</h3>
                <dl class="gmv-details">
                  <div>
                    <dt>{{ t("gmvMax.fields.preset") }}</dt>
                    <dd>
                      {{
                        t(
                          `gmvMax.presets.${campaignWorkspace.policy.preset}`,
                        )
                      }}
                    </dd>
                  </div>
                  <div>
                    <dt>{{ t("gmvMax.fields.automation") }}</dt>
                    <dd>
                      {{
                        campaignWorkspace.policy.automationEnabled
                          ? t("gmvMaxConsole.enabled")
                          : t("gmvMaxConsole.manual")
                      }}
                    </dd>
                  </div>
                  <div>
                    <dt>{{ t("gmvMaxAdvanced.shadow") }}</dt>
                    <dd>
                      {{
                        campaignWorkspace.policy.shadowMode
                          ? t("gmvMaxConsole.enabled")
                          : t("gmvMaxConsole.manual")
                      }}
                    </dd>
                  </div>
                </dl>
                <button
                  class="gmv-button gmv-button--primary"
                  @click="openPolicy(campaignWorkspace.campaign.id)"
                >
                  <SlidersHorizontal class="gmv-icon" />{{
                    t("gmvMaxConsole.editPolicy")
                  }}
                </button>
              </article>
              <article>
                <h3>{{ t("gmvMaxCampaignWorkspace.recentActions") }}</h3>
                <div class="gmv-mini-actions">
                  <button
                    v-for="item in campaignWorkspace.actions.items.slice(
                      0,
                      6,
                    )"
                    :key="item.id"
                    @click="openAction(item.id)"
                  >
                    <span
                      :class="['gmv-status', statusClass(item.status)]"
                      >{{ item.actionType || item.kind }}</span
                    ><strong
                      >{{
                        formatCny(
                          item.currentBudget,
                          campaignWorkspace.campaign.storeId,
                        )
                      }}
                      &gt;
                      {{
                        formatCny(
                          item.proposedBudget,
                          campaignWorkspace.campaign.storeId,
                        )
                      }}</strong
                    ><small>{{ item.evidence.endDate }}</small>
                  </button>
                  <div
                    v-if="!campaignWorkspace.actions.items.length"
                    class="gmv-empty gmv-empty--small"
                  >
                    {{ t("gmvMax.empty.recommendations") }}
                  </div>
                </div>
              </article>
            </div>
          </section>
        </template>
      </div>

      <div
        v-else-if="drawer.kind === 'campaignRecommendations'"
        class="gmv-drawer__body"
        data-testid="gmv-campaign-recommendations"
      >
        <div class="gmv-campaign-recommendations__heading">
          <div>
            <strong>{{ selectedRecommendationCampaign?.name }}</strong
            ><small>{{
              t("gmvMaxCampaignRecommendations.subtitle", {
                count: selectedCampaignRecommendations.length,
              })
            }}</small>
          </div>
          <span class="gmv-status is-warning">{{
            selectedCampaignRecommendations.length
          }}</span>
        </div>
        <div
          v-if="selectedCampaignRecommendations.length"
          class="gmv-campaign-recommendations__list"
        >
          <button
            v-for="item in selectedCampaignRecommendations"
            :key="item.id"
            type="button"
            @click="openAction(item.id)"
          >
            <span
              :class="[
                'gmv-status',
                item.kind === 'scale_up' ? 'is-success' : 'is-warning',
              ]"
              >{{ recommendationActionLabel(item) }}</span
            ><strong>{{ recommendationReasonLabel(item.reason) }}</strong
            ><small
              >{{ t("gmvMaxRecommendationUi.statisticsPeriod") }}
              {{ formatEvidenceRange(item) }}</small
            ><ChevronRight class="gmv-icon" />
          </button>
        </div>
        <div v-else class="gmv-empty">
          {{ t("gmvMaxCampaignRecommendations.empty") }}
        </div>
      </div>

      <div
        v-else-if="
          drawer.kind === 'policy' &&
          selectedPolicyCampaign &&
          policyDrafts[selectedPolicyCampaign.id]
        "
        class="gmv-drawer__body"
      >
        <div class="gmv-summary-strip">
          <span
            ><small>{{ t("gmvMax.fields.budget") }}</small
            ><strong>{{
              formatCny(
                selectedPolicyCampaign.budget,
                selectedPolicyCampaign.storeId,
              )
            }}</strong></span
          ><span
            ><small>{{ t("gmvMax.fields.targetRoi") }}</small
            ><strong>{{
              formatRoi(selectedPolicyCampaign.roasBid)
            }}</strong></span
          ><span
            ><small>{{ t("gmvMax.fields.type") }}</small
            ><strong>{{
              selectedPolicyCampaign.campaignType
            }}</strong></span
          >
        </div>
        <div class="gmv-drawer-section">
          <h3>{{ t("gmvMaxConsole.strategy") }}</h3>
          <label
            ><span>{{ t("gmvMax.fields.preset") }}</span
            ><select
              v-model="policyDrafts[selectedPolicyCampaign.id].preset"
            >
              <option value="roi_guard">
                {{ t("gmvMax.presets.roi_guard") }}
              </option>
              <option value="balanced_growth">
                {{ t("gmvMax.presets.balanced_growth") }}
              </option>
              <option value="gmv_growth">
                {{ t("gmvMax.presets.gmv_growth") }}
              </option>
            </select></label
          >
          <div class="gmv-two-col">
            <label
              ><span>{{ t("gmvMax.fields.minRoi") }}</span
              ><input
                v-model="
                  policyDrafts[selectedPolicyCampaign.id].minRoi
                " /></label
            ><label
              ><span
                >{{ t("gmvMaxAdvanced.fields.targetCpa") }} ({{
                  t("gmvMaxCurrency.cnyUnit")
                }})</span
              ><input
                :value="
                  moneyInputValue(
                    policyDrafts[selectedPolicyCampaign.id].targetCpa,
                    selectedPolicyCampaign.storeId,
                  )
                "
                inputmode="decimal"
                :disabled="
                  storeCnyRate(selectedPolicyCampaign.storeId) === null
                "
                @input="
                  policyDrafts[selectedPolicyCampaign.id].targetCpa =
                    sourceMoneyValue(
                      inputText($event),
                      selectedPolicyCampaign.storeId,
                    )
                " /></label
            ><label
              ><span
                >{{ t("gmvMaxAdvanced.fields.testBudget") }} ({{
                  t("gmvMaxCurrency.cnyUnit")
                }})</span
              ><input
                :value="
                  moneyInputValue(
                    policyDrafts[selectedPolicyCampaign.id]
                      .creativeTestBudget,
                    selectedPolicyCampaign.storeId,
                  )
                "
                inputmode="decimal"
                :disabled="
                  storeCnyRate(selectedPolicyCampaign.storeId) === null
                "
                @input="
                  policyDrafts[
                    selectedPolicyCampaign.id
                  ].creativeTestBudget = sourceMoneyValue(
                    inputText($event),
                    selectedPolicyCampaign.storeId,
                  )
                " /></label
            ><label
              ><span>{{ t("gmvMaxConsole.safetyMargin") }} (%)</span
              ><input
                v-model.number="
                  policyDrafts[selectedPolicyCampaign.id]
                    .profitSafetyMarginPercent
                "
                type="number" /></label
            ><label
              ><span
                >{{
                  t("gmvMaxCreativeExperiment.explorationShare")
                }}
                (%)</span
              ><input
                v-model.number="
                  policyDrafts[selectedPolicyCampaign.id]
                    .creativeExplorationSharePercent
                "
                type="number"
                min="5"
                max="30" /></label
            ><label
              ><span>{{ t("gmvMaxCreativeExperiment.minPool") }}</span
              ><input
                v-model.number="
                  policyDrafts[selectedPolicyCampaign.id]
                    .minExplorationCreatives
                "
                type="number"
                min="2"
                max="10" /></label
            ><label
              ><span>{{ t("gmvMaxCreativeExperiment.winnerCap") }} (%)</span
              ><input
                v-model.number="
                  policyDrafts[selectedPolicyCampaign.id]
                    .winnerTrafficCapPercent
                "
                type="number"
                min="50"
                max="90"
            /></label>
          </div>
        </div>
        <div class="gmv-drawer-section">
          <h3>{{ t("gmvMaxConsole.executionMode") }}</h3>
          <label class="gmv-switch-row"
            ><span
              ><strong>{{ t("gmvMax.fields.automation") }}</strong
              ><small>{{ t("gmvMaxConsole.automationHint") }}</small></span
            ><input
              v-model="
                policyDrafts[selectedPolicyCampaign.id].automationEnabled
              "
              type="checkbox" /></label
          ><label class="gmv-switch-row"
            ><span
              ><strong>{{ t("gmvMaxAdvanced.fields.shadowMode") }}</strong
              ><small>{{ t("gmvMaxConsole.shadowHint") }}</small></span
            ><input
              v-model="policyDrafts[selectedPolicyCampaign.id].shadowMode"
              type="checkbox" /></label
          ><label class="gmv-switch-row"
            ><span
              ><strong>{{ t("gmvMaxAdvanced.fields.pilot") }}</strong
              ><small>{{ t("gmvMaxConsole.pilotHint") }}</small></span
            ><input
              v-model="policyDrafts[selectedPolicyCampaign.id].pilotEnabled"
              type="checkbox"
          /></label>
        </div>
        <div class="gmv-drawer-section">
          <h3>{{ t("gmvMaxConsole.permissions") }}</h3>
          <div class="gmv-permission-grid">
            <label
              v-for="permission in [
                'budgetPermission',
                'roiPermission',
                'creativePermission',
                'statusPermission',
                'sessionPermission',
              ]"
              :key="permission"
              ><input
                v-model="
                  (policyDrafts[selectedPolicyCampaign.id] as any)[
                    permission
                  ]
                "
                type="checkbox"
              /><span>{{
                t(`gmvMaxConsole.permission.${permission}`)
              }}</span></label
            >
          </div>
        </div>
        <footer>
          <button
            class="gmv-button gmv-button--secondary"
            @click="closeDrawer"
          >
            {{ t("gmvMax.actions.reject") }}</button
          ><button
            v-if="isOwner()"
            class="gmv-button gmv-button--primary"
            @click="savePolicy(selectedPolicyCampaign.id)"
          >
            <Save class="gmv-icon" />{{ t("gmvMax.actions.save") }}
          </button>
        </footer>
      </div>

      <div v-else-if="drawer.kind === 'rule'" class="gmv-drawer__body">
        <div class="gmv-drawer-section">
          <label
            ><span>{{ t("gmvMaxAdvanced.fields.ruleName") }}</span
            ><input v-model="ruleDraft.name" /></label
          ><label
            ><span>{{ t("gmvMaxCurrency.storeScope") }}</span
            ><select v-model="ruleDraft.storeId">
              <option
                v-for="store in uniqueStores"
                :key="store.storeId"
                :value="store.storeId"
              >
                {{ store.storeName }}
              </option>
            </select></label
          ><label
            ><span>{{ t("gmvMax.fields.preset") }}</span
            ><select v-model="ruleDraft.preset">
              <option value="roi_guard">
                {{ t("gmvMax.presets.roi_guard") }}
              </option>
              <option value="balanced_growth">
                {{ t("gmvMax.presets.balanced_growth") }}
              </option>
              <option value="gmv_growth">
                {{ t("gmvMax.presets.gmv_growth") }}
              </option>
            </select></label
          >
          <div class="gmv-two-col">
            <label
              ><span>{{ t("gmvMax.fields.minRoi") }}</span
              ><input v-model="ruleDraft.minRoi" /></label
            ><label
              ><span
                >{{ t("gmvMaxAdvanced.fields.targetCpa") }} ({{
                  t("gmvMaxCurrency.cnyUnit")
                }})</span
              ><input
                :value="
                  moneyInputValue(ruleDraft.targetCpa, ruleDraft.storeId)
                "
                inputmode="decimal"
                :disabled="storeCnyRate(ruleDraft.storeId) === null"
                @input="
                  ruleDraft.targetCpa = sourceMoneyValue(
                    inputText($event),
                    ruleDraft.storeId,
                  )
                " /></label
            ><label
              ><span
                >{{ t("gmvMaxAdvanced.fields.testBudget") }} ({{
                  t("gmvMaxCurrency.cnyUnit")
                }})</span
              ><input
                :value="
                  moneyInputValue(
                    ruleDraft.creativeTestBudget,
                    ruleDraft.storeId,
                  )
                "
                inputmode="decimal"
                :disabled="storeCnyRate(ruleDraft.storeId) === null"
                @input="
                  ruleDraft.creativeTestBudget = sourceMoneyValue(
                    inputText($event),
                    ruleDraft.storeId,
                  )
                " /></label
            ><label
              ><span>{{ t("gmvMaxConsole.safetyMargin") }} (%)</span
              ><input
                v-model.number="ruleDraft.profitSafetyMarginPercent"
                type="number"
            /></label>
          </div>
        </div>
        <footer>
          <button
            class="gmv-button gmv-button--secondary"
            @click="closeDrawer"
          >
            {{ t("gmvMax.actions.reject") }}</button
          ><button
            class="gmv-button gmv-button--primary"
            @click="saveRuleDraft"
          >
            <Save class="gmv-icon" />{{ t("gmvMax.actions.save") }}
          </button>
        </footer>
      </div>

      <div v-else-if="drawer.kind === 'product'" class="gmv-drawer__body">
        <div class="gmv-drawer-section">
          <div class="gmv-two-col">
            <label
              ><span>{{ t("gmvMaxAdvanced.fields.store") }}</span
              ><select v-model="productDraft.storeId">
                <option value="">-</option>
                <option
                  v-for="store in uniqueStores"
                  :key="store.storeId"
                  :value="store.storeId"
                >
                  {{ store.storeName }}
                </option>
              </select></label
            >
            <label
              ><span>{{ t("gmvMaxCostScope.campaign") }}</span
              ><select v-model="productDraft.campaignId">
                <option value="">
                  {{ t("gmvMaxCostScope.storeDefault") }}
                </option>
                <option
                  v-for="campaign in dashboard.campaigns.filter(
                    (item) =>
                      !productDraft.storeId ||
                      item.storeId === productDraft.storeId,
                  )"
                  :key="campaign.id"
                  :value="campaign.id"
                >
                  {{ campaign.name }}
                </option>
              </select></label
            >
            <label
              ><span>{{ t("gmvMaxAdvanced.fields.productId") }}</span
              ><input v-model="productDraft.productId"
            /></label>
            <label
              ><span>{{ t("gmvMaxAdvanced.fields.product") }}</span
              ><input v-model="productDraft.productName"
            /></label>
            <label v-if="!productHasMultipleSkus"
              ><span
                >{{ t("gmvMaxSku.price") }} ({{
                  t("gmvMaxCurrency.cnyUnit")
                }})</span
              ><input
                :value="
                  moneyInputValue(
                    productDraft.sellingPrice,
                    productDraft.storeId,
                  )
                "
                inputmode="decimal"
                :disabled="storeCnyRate(productDraft.storeId) === null"
                @input="
                  productDraft.sellingPrice = sourceMoneyValue(
                    inputText($event),
                    productDraft.storeId,
                  )
                "
            /></label>
            <label
              ><span>{{ t("gmvMaxCostData.currency") }}</span
              ><input
                :value="t('gmvMaxCurrency.cnyUnit')"
                disabled
              /><small>{{
                t("gmvMaxCurrency.inputConversionHint")
              }}</small></label
            >
          </div>
          <div v-if="productHasCatalogRange" class="gmv-sku-range">
            <div>
              <span>{{ t("gmvMaxSku.minimum") }}</span
              ><strong>{{
                formatCny(
                  productDraft.catalogMinPrice || "0",
                  productDraft.storeId,
                )
              }}</strong>
            </div>
            <div>
              <span>{{ t("gmvMaxSku.maximum") }}</span
              ><strong>{{
                formatCny(
                  productDraft.catalogMaxPrice || "0",
                  productDraft.storeId,
                )
              }}</strong>
            </div>
            <p>
              <ShieldAlert class="gmv-icon" />{{
                t("gmvMaxSku.rangeWarning")
              }}
            </p>
          </div>
          <div class="gmv-cost-catalog">
            <span
              :class="[
                'gmv-status',
                statusClass(
                  productDraft.gmvMaxAdsStatus ||
                    productDraft.catalogStatus ||
                    '',
                ),
              ]"
              >{{
                productDraft.gmvMaxAdsStatus ||
                productDraft.catalogStatus ||
                t("gmvMaxCatalog.notSynced")
              }}</span
            ><small>{{
              productDraft.catalogSyncedAt
                ? `${t("gmvMaxCatalog.syncedAt")} ${formatDate(productDraft.catalogSyncedAt)}`
                : t("gmvMaxCostData.catalogHint")
            }}</small>
          </div>
        </div>

        <div class="gmv-drawer-section gmv-sku-section">
          <div class="gmv-drawer-section__heading">
            <div>
              <h3>{{ t("gmvMaxSku.title") }}</h3>
              <p>{{ t("gmvMaxSku.subtitle") }}</p>
            </div>
            <button
              class="gmv-button gmv-button--secondary"
              data-testid="gmv-add-product-sku"
              @click="addProductVariant"
            >
              <Plus class="gmv-icon" />{{ t("gmvMaxSku.add") }}
            </button>
          </div>
          <div
            v-if="!(productDraft.variants || []).length"
            class="gmv-empty gmv-empty--small"
          >
            {{ t("gmvMaxSku.empty") }}
          </div>
          <article
            v-for="(variant, index) in productDraft.variants || []"
            :key="variant.id"
            class="gmv-sku-card"
            data-testid="gmv-product-sku-card"
          >
            <header>
              <strong>{{
                variant.name || `${t("gmvMaxSku.title")} ${index + 1}`
              }}</strong
              ><button
                class="gmv-icon-button"
                :aria-label="t('gmvMaxSku.remove')"
                @click="removeProductVariant(index)"
              >
                <Trash2 class="gmv-icon" />
              </button>
            </header>
            <div class="gmv-two-col">
              <label
                ><span>{{ t("gmvMaxSku.name") }}</span
                ><select
                  v-if="productSpecs.length"
                  :value="variant.skuId || ''"
                  data-testid="gmv-product-sku-select"
                  @change="pickVariantSpec(variant, inputText($event))"
                >
                  <option v-if="!variant.skuId" value="" disabled>
                    {{ variant.name ? t("gmvMaxSku.unlinked", { name: variant.name }) : t("gmvMaxSku.choose") }}
                  </option>
                  <option
                    v-else-if="!productSpecs.some((item) => item.skuId === variant.skuId)"
                    :value="variant.skuId"
                  >
                    {{ variant.name }}
                  </option>
                  <option
                    v-for="spec in variantSpecs(variant)"
                    :key="spec.skuId"
                    :value="spec.skuId"
                  >
                    {{ spec.name || spec.sellerSku || spec.skuId }}
                  </option></select
                ><input v-else v-model="variant.name"
              /></label>
              <label
                ><span
                  >{{ t("gmvMaxSku.price") }} ({{
                    t("gmvMaxCurrency.cnyUnit")
                  }})</span
                ><input
                  :value="
                    moneyInputValue(
                      variant.sellingPrice,
                      productDraft.storeId,
                    )
                  "
                  inputmode="decimal"
                  @input="
                    variant.sellingPrice = sourceMoneyValue(
                      inputText($event),
                      productDraft.storeId,
                    )
                  "
              /></label>
              <label v-for="field in moneyCostFields" :key="field"
                ><span
                  >{{ t(`gmvMaxAdvanced.cost.${field}`) }} ({{
                    t("gmvMaxCurrency.cnyUnit")
                  }})</span
                ><input
                  :value="
                    moneyInputValue(variant[field], productDraft.storeId)
                  "
                  inputmode="decimal"
                  :placeholder="t('gmvMaxSku.inherited')"
                  @input="
                    setMoneyField(
                      variant as unknown as Record<string, unknown>,
                      field,
                      $event,
                      productDraft.storeId,
                    )
                  "
              /></label>
            </div>
            <div class="gmv-sku-card__preview">
              <span
                >{{ t("gmvMaxCostData.contributionMargin") }}
                <strong>{{
                  variantDraftProfitPreview(variant)
                    ? formatPercent(
                        variantDraftProfitPreview(variant)
                          ?.contributionMarginRate,
                      )
                    : "-"
                }}</strong></span
              ><span
                >{{ t("gmvMaxCampaignWorkspace.breakEvenRoi") }}
                <strong>{{
                  variantDraftProfitPreview(variant)?.profitable
                    ? formatRoi(
                        variantDraftProfitPreview(variant)?.breakEvenRoi,
                      )
                    : "-"
                }}</strong></span
              >
            </div>
          </article>
          <p
            v-if="(productDraft.variants || []).length"
            class="gmv-sku-note"
          >
            {{ t("gmvMaxSku.worstCase") }}
          </p>
        </div>

        <div class="gmv-drawer-section">
          <h3>{{ t("gmvMaxAdvanced.profit.title") }}</h3>
          <p class="gmv-section-hint">{{ t("gmvMaxSku.inherited") }}</p>
          <div class="gmv-two-col">
            <label v-for="field in moneyCostFields" :key="field"
              ><span
                >{{ t(`gmvMaxAdvanced.cost.${field}`) }} ({{
                  t("gmvMaxCurrency.cnyUnit")
                }})</span
              ><input
                :value="
                  moneyInputValue(productDraft[field], productDraft.storeId)
                "
                inputmode="decimal"
                :disabled="storeCnyRate(productDraft.storeId) === null"
                @input="
                  setMoneyField(
                    productDraft as unknown as Record<string, unknown>,
                    field,
                    $event,
                    productDraft.storeId,
                  )
                " /></label
            ><label v-for="field in rateCostFields" :key="field"
              ><span
                >{{ t(`gmvMaxAdvanced.cost.${field}`) }} ({{
                  t("gmvMaxRateInput.percentUnit")
                }})</span
              ><input
                :value="percentInputValue(productDraft[field])"
                type="number"
                inputmode="decimal"
                min="0"
                max="100"
                step="0.1"
                :placeholder="t('gmvMaxRateInput.placeholder')"
                @input="
                  setPercentField(
                    productDraft as unknown as Record<string, unknown>,
                    field,
                    $event,
                  )
                "
              /><small>{{ t("gmvMaxRateInput.example") }}</small></label
            >
          </div>
        </div>
        <div class="gmv-summary-strip gmv-summary-strip--cost">
          <span
            ><small>{{ t("gmvMaxCostData.contributionMargin") }}</small
            ><strong>{{
              productDraftProfitPreview
                ? formatPercent(
                    productDraftProfitPreview.contributionMarginRate,
                  )
                : "-"
            }}</strong></span
          ><span
            ><small>{{ t("gmvMaxCampaignWorkspace.breakEvenRoi") }}</small
            ><strong>{{
              productDraftProfitPreview?.profitable
                ? formatRoi(productDraftProfitPreview.breakEvenRoi)
                : "-"
            }}</strong></span
          ><span
            ><small>{{ t("gmvMaxCostData.protectedFloor") }}</small
            ><strong>{{
              productDraftProfitPreview?.profitable
                ? formatRoi(productDraftProfitPreview.effectiveRoiFloor)
                : "-"
            }}</strong></span
          >
        </div>
        <div
          v-if="!productDraftProfitPreview?.profitable"
          class="gmv-alert gmv-alert--warning"
        >
          <ShieldAlert class="gmv-icon" />{{
            productHasMultipleSkus && !(productDraft.variants || []).length
              ? t("gmvMaxSku.rangeWarning")
              : t("gmvMaxCostData.completeCostHint")
          }}
        </div>
        <footer>
          <button
            class="gmv-button gmv-button--secondary"
            @click="closeDrawer"
          >
            {{ t("gmvMax.actions.reject") }}</button
          ><button
            class="gmv-button gmv-button--primary"
            @click="saveProductDraft"
          >
            <Save class="gmv-icon" />{{ t("gmvMax.actions.save") }}
          </button>
        </footer>
      </div>

      <!-- 店铺默认成本：从利润页挪进抽屉 -->
      <div
        v-else-if="drawer.kind === 'store' && drawer.id"
        class="gmv-drawer__body"
        data-testid="gmv-store-cost-drawer"
      >
        <p class="gmv-drawer__lead">
          <strong>{{ dashboard.bindings.find((item) => item.storeId === drawer.id)?.storeName || drawer.id }}</strong>
          <small>{{ t("gmvProfit.storeDrawerHint") }}</small>
        </p>
        <template v-if="storeCostDrafts[drawer.id]">
          <div class="gmv-account-metadata" data-testid="gmv-account-metadata">
            <article>
              <Store class="gmv-account-metadata__icon" />
              <div>
                <span>{{ t("gmvMaxCurrency.sourceCurrency") }}</span><strong>{{ storeCostDrafts[drawer.id].currency || "-" }}</strong><small>{{ t("gmvMaxCurrency.syncedField") }}</small>
              </div>
            </article>
            <article>
              <Clock3 class="gmv-account-metadata__icon" />
              <div>
                <span>{{ t("gmvMaxCurrency.timezone") }}</span><strong>{{ storeCostDrafts[drawer.id].timezone || "-" }}</strong><small>{{ t("gmvMaxCurrency.timezoneHint") }}</small>
              </div>
            </article>
            <article :class="{ 'is-error': storeCostDrafts[drawer.id].exchangeRateError }">
              <CircleDollarSign class="gmv-account-metadata__icon" />
              <div>
                <span>{{ t("gmvMaxCurrency.cnyRate") }}</span><strong>{{ formatExchangeRate(storeCostDrafts[drawer.id].cnyExchangeRate) }}</strong>
                <small v-if="storeCostDrafts[drawer.id].exchangeRateUpdatedAt">{{ storeCostDrafts[drawer.id].exchangeRateSource || t("gmvMaxCurrency.automaticSource") }} / {{ formatDate(storeCostDrafts[drawer.id].exchangeRateUpdatedAt) }}</small>
                <small v-else>{{ storeCostDrafts[drawer.id].exchangeRateError ? t("gmvMaxCurrency.syncFailed") : t("gmvMaxCurrency.syncPending") }}</small>
              </div>
            </article>
          </div>
          <div class="gmv-form-grid gmv-form-grid--cost">
            <label v-for="field in moneyCostFields" :key="field"
              ><span>{{ t(`gmvMaxAdvanced.cost.${field}`) }} ({{ t("gmvMaxCurrency.cnyUnit") }})</span
              ><input
                :value="moneyInputValue(storeCostDrafts[drawer.id][field], drawer.id)"
                inputmode="decimal"
                :disabled="storeCnyRate(drawer.id) === null"
                @input="setMoneyField(storeCostDrafts[drawer.id!] as unknown as Record<string, unknown>, field, $event, drawer.id)"
            /></label>
            <label v-for="field in rateCostFields" :key="field"
              ><span>{{ t(`gmvMaxAdvanced.cost.${field}`) }} ({{ t("gmvMaxRateInput.percentUnit") }})</span
              ><input
                :value="percentInputValue(storeCostDrafts[drawer.id][field])"
                type="number"
                inputmode="decimal"
                min="0"
                max="100"
                step="0.1"
                :placeholder="t('gmvMaxRateInput.placeholder')"
                @input="setPercentField(storeCostDrafts[drawer.id!] as unknown as Record<string, unknown>, field, $event)"
              /><small>{{ t("gmvMaxRateInput.example") }}</small></label
            >
          </div>
        </template>
        <div v-if="storeCnyRate(drawer.id) === null" class="gmv-alert gmv-alert--warning">
          <CircleDollarSign class="gmv-icon" />{{ storeCostDrafts[drawer.id]?.exchangeRateError ? t("gmvMaxCurrency.syncFailedHint") : t("gmvMaxCurrency.missingHint") }}
        </div>
        <footer>
          <button class="gmv-button gmv-button--secondary" @click="closeDrawer">{{ t("gmvProfit.cancel") }}</button
          ><button
            class="gmv-button gmv-button--primary"
            data-testid="gmv-store-cost-save"
            @click="saveStoreCost(drawer.id!); closeDrawer()"
          >
            <Save class="gmv-icon" />{{ t("gmvMax.actions.save") }}
          </button>
        </footer>
      </div>

      <div
        v-else-if="drawer.kind === 'action' && selectedAction"
        class="gmv-drawer__body"
      >
        <div class="gmv-action-hero">
          <span
            :class="['gmv-status', statusClass(selectedAction.status)]"
            >{{
              t(
                `gmvMax.status.${selectedAction.status}`,
                selectedAction.status,
              )
            }}</span
          >
          <h3>{{ campaignName(selectedAction.campaignId) }}</h3>
          <p>{{ recommendationReasonLabel(selectedAction.reason) }}</p>
        </div>
        <div class="gmv-summary-strip">
          <span
            ><small>{{ t("gmvMax.fields.budget") }}</small
            ><strong>{{
              metricNumber(selectedAction.currentBudget) ===
              metricNumber(selectedAction.proposedBudget)
                ? t("gmvMaxRecommendationUi.unchanged")
                : `${formatCny(selectedAction.currentBudget, campaignStoreId(selectedAction.campaignId))} > ${formatCny(selectedAction.proposedBudget, campaignStoreId(selectedAction.campaignId))}`
            }}</strong></span
          ><span v-if="selectedAction.proposedRoasBid !== ''"
            ><small>{{ t("gmvMax.fields.targetRoi") }}</small
            ><strong>{{
              metricNumber(selectedAction.currentRoasBid) ===
              metricNumber(selectedAction.proposedRoasBid)
                ? t("gmvMaxRecommendationUi.unchanged")
                : `${formatRoi(selectedAction.currentRoasBid)} > ${formatRoi(selectedAction.proposedRoasBid)}`
            }}</strong></span
          >
        </div>
        <div
          v-if="selectedAction.status === 'failed'"
          class="gmv-action-failure gmv-action-failure--drawer"
          data-testid="gmv-action-failure-details"
        >
          <ShieldAlert />
          <div>
            <strong>{{
              t("gmvMaxIssueResolutions.executionFailed")
            }}</strong
            ><span>{{
              selectedAction.lastError ||
              t("gmvMaxIssueResolutions.failureUnknown")
            }}</span
            ><small>{{
              selectedAction.writeAttempted &&
              !selectedAction.platformStateVerified
                ? t("gmvMaxIssueResolutions.verifyBeforeRetry")
                : selectedAction.retryAllowed
                  ? t("gmvMaxIssueResolutions.safeToRetry")
                  : t("gmvMaxIssueResolutions.reviewAudit")
            }}</small>
          </div>
        </div>
        <dl class="gmv-details">
          <div>
            <dt>{{ t("gmvMaxRecommendationUi.statisticsPeriod") }}</dt>
            <dd>{{ formatEvidenceRange(selectedAction) }}</dd>
          </div>
          <div>
            <dt>{{ t("gmvMaxAdvanced.fields.profitFloor") }}</dt>
            <dd>
              {{ formatRoi(selectedAction.profitGuard?.effectiveRoiFloor) }}
            </dd>
          </div>
          <div>
            <dt>{{ t("gmvMax.fields.orders") }}</dt>
            <dd>
              {{ formatInteger(selectedAction.evidence.totalOrders) }}
            </dd>
          </div>
          <div v-if="selectedAction.remoteRequestId">
            <dt>{{ t("gmvMaxExecutionTruth.requestId") }}</dt>
            <dd>{{ selectedAction.remoteRequestId }}</dd>
          </div>
          <div v-if="selectedAction.status === 'executed'">
            <dt>{{ t("gmvMaxExecutionTruth.platformState") }}</dt>
            <dd>
              {{
                t(
                  selectedAction.platformStateVerified
                    ? "gmvMaxExecutionTruth.platformVerified"
                    : "gmvMaxExecutionTruth.platformAccepted",
                )
              }}
            </dd>
          </div>
          <div v-if="selectedAction.calibration">
            <dt>{{ t("gmvMaxCalibration.step") }}</dt>
            <dd>
              x{{
                selectedAction.calibration.budgetStepMultiplier.toFixed(2)
              }}
              / {{ selectedAction.calibration.sampleCount }}
              {{ t("gmvMaxCalibration.samples") }}
            </dd>
          </div>
        </dl>
        <footer>
          <button
            v-if="['pending', 'failed'].includes(selectedAction.status)"
            class="gmv-button gmv-button--secondary"
            v-need="['ads', 'editAds']"
            @click="
              reject(selectedAction.id);
              closeDrawer();
            "
          >
            {{
              selectedAction.status === "failed"
                ? t("gmvMaxRecovery.acknowledge")
                : t("gmvMax.actions.reject")
            }}</button
          ><button
            v-if="selectedAction.status === 'pending'"
            class="gmv-button gmv-button--primary"
            v-need="['ads', 'editAds']"
            @click="
              approve(selectedAction.id);
              closeDrawer();
            "
          >
            {{ t("gmvMaxExecutionTruth.approveAndExecute") }}</button
          ><button
            v-if="
              selectedAction.status === 'failed' &&
              selectedAction.retryAllowed
            "
            class="gmv-button gmv-button--primary"
            v-need="['ads', 'editAds']"
            @click="
              approve(selectedAction.id);
              closeDrawer();
            "
          >
            <RotateCcw class="gmv-icon" />{{
              t("gmvMaxSop.actions.retry")
            }}</button
          ><button
            v-if="
              selectedAction.status === 'executed' &&
              selectedAction.reversible
            "
            class="gmv-button gmv-button--secondary"
            v-need="['ads', 'editAds']"
            @click="
              rollback(selectedAction.id);
              closeDrawer();
            "
          >
            <RotateCcw class="gmv-icon" />{{
              t("gmvMaxAdvanced.actions.restore")
            }}
          </button>
        </footer>
      </div>
    </aside>
  </div>
</Teleport>
</template>
