<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type { CustomTarget, Target } from "../../../shared/loadout-bridge";
import { messageOf } from "../error-message";
import { useLoadoutBridge } from "../loadout-bridge";
import AddCustomTarget from "./AddCustomTarget.vue";
import TargetGroup from "./TargetGroup.vue";

const bridge = useLoadoutBridge();
const targets = ref<Target[]>([]);
const loadState = ref<"loading" | "loaded" | "failed">("loading");
const feedback = ref<
  | { kind: "none" }
  | { kind: "status"; message: string }
  | { kind: "error"; message: string }
>({ kind: "none" });
const statusMessage = computed(() =>
  feedback.value.kind === "status" ? feedback.value.message : ""
);
const errorMessage = computed(() =>
  feedback.value.kind === "error" ? feedback.value.message : ""
);

const builtInTargets = computed(() =>
  targets.value.filter((target) => target.kind === "built-in")
);
const detectedTargets = computed(() =>
  builtInTargets.value.filter((target) => target.detected)
);
const otherTargets = computed(() =>
  builtInTargets.value.filter((target) => !target.detected)
);
const customTargets = computed(() =>
  targets.value.filter((target) => target.kind === "custom")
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

function describeTargetState(target: Target): string {
  return target.enabled
    ? `${target.name} is now enabled.`
    : `${target.name} is now disabled.`;
}

function showStatus(message: string) {
  feedback.value = { kind: "status", message };
}

function showError(message: string) {
  feedback.value = { kind: "error", message };
}

async function setTargetEnabled(target: Target, enabled: boolean) {
  try {
    const updated = await bridge.setTargetEnabled(target.id, enabled);
    targets.value = targets.value.map((existing) =>
      existing.id === updated.id ? updated : existing
    );
    showStatus(describeTargetState(updated));
  } catch (error) {
    showError(
      `loadout couldn't save your choice for ${target.name}: ${messageOf(error)}`
    );
  }
}

function showAddedTarget(target: CustomTarget) {
  targets.value = [...targets.value, target];
  showStatus(`${target.name} was added and is enabled.`);
}

async function removeCustomTarget(target: Target) {
  try {
    await bridge.removeCustomTarget(target.id);
    targets.value = targets.value.filter(
      (existing) => existing.id !== target.id
    );
    showStatus(
      `${target.name} was removed. Its folder and files were left untouched.`
    );
  } catch (error) {
    showError(`loadout couldn't remove ${target.name}: ${messageOf(error)}`);
  }
}
</script>

<template>
  <div class="targets-screen">
    <header>
      <h1>Targets</h1>
      <p class="targets-intro">
        Choose which AI tools and folders are enabled to receive Skills from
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
        title="Custom Targets"
        :targets="customTargets"
        variant="custom"
        empty-message="Add any folder on this computer that an AI tool reads Skills from."
        @toggle="setTargetEnabled"
        @remove="removeCustomTarget"
      >
        <AddCustomTarget @added="showAddedTarget" @failed="showError" />
      </TargetGroup>
      <TargetGroup
        title="Other supported AI tools"
        :targets="otherTargets"
        variant="undetected"
      />
    </template>
    <p role="status" class="status-message">{{ statusMessage }}</p>
  </div>
</template>
