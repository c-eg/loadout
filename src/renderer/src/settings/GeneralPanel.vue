<script setup lang="ts">
import { onMounted, shallowRef } from "vue";
import type { WindowSettings } from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";

defineProps<{ visible: boolean }>();
const bridge = useLoadoutBridge();
const announce = useAnnouncement();
const labels = {
  startWithWindows: "Start Loadout with Windows",
  minimiseToTray: "Minimise to tray",
  closeToTray: "Close to tray",
};
type State =
  | { kind: "loading" }
  | { kind: "load-failed"; error: string }
  | { kind: "ready" | "saving"; settings: WindowSettings }
  | { kind: "save-failed"; settings: WindowSettings; error: string };
const state = shallowRef<State>({ kind: "loading" });

async function load() {
  state.value = { kind: "loading" };
  try {
    state.value = { kind: "ready", settings: await bridge.getWindowSettings() };
  } catch (error) {
    state.value = { kind: "load-failed", error: messageOf(error) };
  }
}
onMounted(load);
defineExpose({
  reload() {
    if (state.value.kind === "load-failed") void load();
  },
});

async function toggle(key: keyof WindowSettings, event: Event) {
  if (!("settings" in state.value)) return;
  const { settings } = state.value;
  (event.target as HTMLInputElement).checked = settings[key];
  if (state.value.kind === "saving") return;
  state.value = { kind: "saving", settings };
  const next = { ...settings, [key]: !settings[key] };
  try {
    await bridge.setWindowSettings(next);
    state.value = { kind: "ready", settings: next };
    announce(`${labels[key]} ${next[key] ? "enabled" : "disabled"}.`);
  } catch (error) {
    const help =
      key === "startWithWindows" && settings.startWithWindows
        ? " You can disable Loadout in Windows Settings under Startup apps."
        : "";
    state.value = {
      kind: "save-failed",
      settings,
      error: messageOf(error) + help,
    };
  }
}
</script>

<template>
  <section class="settings-panel" aria-labelledby="general-heading">
    <h2 id="general-heading">General</h2>
    <template v-if="'settings' in state">
      <label v-for="(label, key) in labels" :key="key" class="update-setting">
        {{ label }}
        <input
          type="checkbox"
          role="switch"
          class="target-switch"
          :checked="state.settings[key]"
          :aria-disabled="state.kind === 'saving' || undefined"
          aria-describedby="tray-help"
          @change="toggle(key, $event)"
        />
      </label>
      <p id="tray-help" class="screen-intro">
        Starting with Windows opens Loadout silently in the tray. Double-click
        the tray icon to reopen Loadout or right-click it to exit.
      </p>
    </template>
    <LoadingSkeleton
      v-else-if="state.kind === 'loading'"
      shape="updates"
      :visible="visible"
    />
    <p v-if="'error' in state" role="alert" class="error-message">
      {{ state.error }}
    </p>
  </section>
</template>
