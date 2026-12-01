<script lang="ts">
// Product image preview. State and handlers come from the page via provide/inject (see workspaceContext).
import { defineComponent } from "vue";
import { X } from "lucide-vue-next";
import { useGmvWorkspace } from "../pages/workspaceContext";

export default defineComponent({
  name: "GmvProductImagePreview",
  components: { X },
  setup() {
    return useGmvWorkspace();
  },
});
</script>

<template>
<Teleport to="body">
  <div
    v-if="imagePreview"
    class="gmv-image-preview"
    data-testid="gmv-product-image-preview"
    @click.self="closeProductImage"
  >
    <section
      role="dialog"
      aria-modal="true"
      :aria-label="t('gmvMaxProductImage.preview')"
    >
      <header>
        <div>
          <strong>{{ imagePreview.title }}</strong
          ><small>{{ imagePreview.productId }}</small>
        </div>
        <button
          class="gmv-icon-button"
          type="button"
          :title="t('gmvMaxProductImage.close')"
          @click="closeProductImage"
        >
          <X />
        </button>
      </header>
      <div class="gmv-image-preview__stage">
        <img
          :src="imagePreview.url"
          :alt="imagePreview.title"
          @error="closeProductImage"
        />
      </div>
    </section>
  </div>
</Teleport>
</template>
