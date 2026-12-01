<script lang="ts">
// Creative video preview. State and handlers come from the page via provide/inject (see workspaceContext).
import { defineComponent } from "vue";
import { ArrowUpRight, X } from "lucide-vue-next";
import { useGmvWorkspace } from "../pages/workspaceContext";

export default defineComponent({
  name: "GmvCreativeVideoPreview",
  components: { ArrowUpRight, X },
  setup() {
    return useGmvWorkspace();
  },
});
</script>

<template>
<Teleport to="body">
  <div
    v-if="creativeVideoPreview"
    class="gmv-image-preview gmv-video-preview"
    data-testid="gmv-creative-video-preview"
    @click.self="closeCreativeVideo"
  >
    <section
      role="dialog"
      aria-modal="true"
      :aria-label="t('gmvMaxVideoPreview.title')"
    >
      <header>
        <div>
          <strong>{{ creativeVideoPreview.title }}</strong
          ><small
            >{{ creativeVideoPreview.creativeId }} /
            {{ t("gmvMaxVideoPreview.lazyHint") }}</small
          >
        </div>
        <div class="gmv-row__actions">
          <button
            class="gmv-button gmv-button--secondary"
            type="button"
            @click="openCreativeVideoExternal"
          >
            <ArrowUpRight class="gmv-icon" />{{
              t("gmvMaxVideoPreview.openBrowser")
            }}</button
          ><button
            class="gmv-icon-button"
            type="button"
            :title="t('gmvMaxVideoPreview.close')"
            @click="closeCreativeVideo"
          >
            <X />
          </button>
        </div>
      </header>
      <div class="gmv-image-preview__stage gmv-video-preview__stage">
        <iframe
          v-if="creativeVideoPreview.embedded"
          class="gmv-video-preview__player"
          :src="creativeVideoPreview.url"
          :title="creativeVideoPreview.title"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          referrerpolicy="strict-origin-when-cross-origin"
          allowfullscreen
        ></iframe>
        <video
          v-else
          class="gmv-video-preview__player"
          controls
          autoplay
          playsinline
          preload="metadata"
          :src="creativeVideoPreview.url"
        />
      </div>
    </section>
  </div>
</Teleport>
</template>
