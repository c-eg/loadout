<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import { useLoadoutBridge } from "../loadout-bridge";
import TargetGroup from "./TargetGroup.vue";

const bridge = useLoadoutBridge();
const targets = ref<Target[]>([]);
const loadState = ref<"loading" | "loaded" | "failed">("loading");
const feedback = ref<{ kind: "none" } | { kind: "error"; message: string }>({
  kind: "none",
});
const errorMessage = computed(() =>
  feedback.value.kind === "error" ? feedback.value.message : ""
);

const detectedTargets = computed(() =>
  targets.value.filter((target) => target.detected)
);
const otherTargets = computed(() =>
  targets.value.filter((target) => !target.detected)
);

onMounted(async () => {
  try {
    targets.value = await bridge.listTargets();
    loadState.value = "loaded";
  } catch (error) {
    loadState.value = "failed";
    showError(
      `loadout couldn't look for AI tools on this computer: ${messageOf(error)}`
    );
  }
});

function showError(message: string) {
  feedback.value = { kind: "error", message };
}

async function setTargetEnabled(target: Target, enabled: boolean) {
  try {
    const updated = await bridge.setTargetEnabled(target.id, enabled);
    targets.value = targets.value.map((existing) =>
      existing.id === updated.id ? updated : existing
    );
    feedback.value = { kind: "none" };
  } catch (error) {
    showError(
      `loadout couldn't save your choice for ${target.name}: ${messageOf(error)}`
    );
  }
}
</script>

<template>
  <div class="targets-screen">
    <header>
      <h1>Targets</h1>
      <p class="targets-intro">
        Choose which detected AI tools are enabled to receive Skills from
        loadout.
      </p>
    </header>
    <p v-if="errorMessage" role="alert" class="error-message">
      {{ errorMessage }}
    </p>
    <p v-if="loadState === 'loading'">Looking for AI tools on this computer…</p>
    <template v-else-if="loadState === 'loaded'">
      <TargetGroup
        title="Detected on this computer"
        :targets="detectedTargets"
        variant="detected"
        empty-message="No supported AI tools were found on this computer."
        @toggle="setTargetEnabled"
      />
      <TargetGroup
        title="Other supported AI tools"
        :targets="otherTargets"
        variant="undetected"
      />
    </template>
  </div>
</template>
