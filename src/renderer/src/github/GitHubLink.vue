<script setup lang="ts">
import { messageOf } from "../../../shared/error-message";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useLoadoutBridge } from "../loadout-bridge";
import { useToasts } from "../toasts";

const { url } = defineProps<{ url: string }>();
const bridge = useLoadoutBridge();
const { notify, dismiss } = useToasts();
const toastId = "open-github-page";

async function open() {
  try {
    await bridge.openGitHubPage(url);
    dismiss(toastId);
  } catch (error) {
    notify({
      id: toastId,
      kind: "error",
      message: `Loadout couldn't open that page: ${messageOf(error)}`,
    });
  }
}
</script>

<template>
  <a :href="url" @click.prevent="open">
    <slot />
    <span class="visually-hidden">(opens in browser)</span>
    <OutlineIcon name="external-link" />
  </a>
</template>
