<script setup lang="ts">
import { onMounted, shallowRef } from "vue";
import { messageOf } from "../../../shared/error-message";
import type { Appearance } from "../../../shared/loadout-bridge";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import ZoomSetting from "./ZoomSetting.vue";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";

defineProps<{ visible: boolean }>();
const bridge = useLoadoutBridge();
const announce = useAnnouncement();
const labels = {
  system: "System",
  light: "Light",
  dark: "Dark",
} satisfies Record<Appearance, string>;
type State =
  | { kind: "loading" }
  | { kind: "load-failed"; error: string }
  | { kind: "ready" | "saving"; selected: Appearance }
  | { kind: "save-failed"; selected: Appearance; error: string };
const state = shallowRef<State>({ kind: "loading" });

async function load() {
  state.value = { kind: "loading" };
  try {
    state.value = { kind: "ready", selected: await bridge.getAppearance() };
  } catch (cause) {
    state.value = {
      kind: "load-failed",
      error: `Couldn't load theme: ${messageOf(cause)}`,
    };
  }
}

onMounted(load);

// Settings is shown again, and a read that failed may work now.
function reload() {
  if (state.value.kind === "load-failed") void load();
}
defineExpose({ reload });

async function select(choice: Appearance) {
  if (!("selected" in state.value) || state.value.kind === "saving") return;
  const previous = state.value.selected;
  state.value = { kind: "saving", selected: choice };
  try {
    await bridge.setAppearance(choice);
    state.value = { kind: "ready", selected: choice };
    announce(`Theme saved. ${labels[choice]}.`);
  } catch (cause) {
    state.value = {
      kind: "save-failed",
      selected: previous,
      error: `Couldn't save theme: ${messageOf(cause)}`,
    };
  }
}
</script>

<template>
  <section class="settings-panel" aria-labelledby="appearance-heading">
    <h2 id="appearance-heading">Appearance</h2>
    <div class="appearance-setting">
      <span id="theme-label">Theme</span>
      <div
        v-if="'selected' in state"
        class="appearance-options"
        role="radiogroup"
        aria-labelledby="theme-label"
      >
        <label v-for="(label, choice) in labels" :key="choice">
          <input
            type="radio"
            name="appearance"
            :value="choice"
            :checked="state.selected === choice"
            :disabled="state.kind === 'saving' && state.selected !== choice"
            @change="select(choice)"
          />
          <span>{{ label }}</span>
        </label>
      </div>
      <LoadingSkeleton
        v-else-if="state.kind === 'loading'"
        shape="appearance"
        :visible="visible"
      />
    </div>
    <p v-if="'error' in state" role="alert" class="error-message">
      {{ state.error }}
    </p>
    <ZoomSetting />
  </section>
</template>
