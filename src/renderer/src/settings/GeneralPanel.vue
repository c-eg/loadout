<script setup lang="ts">
import { useTemplateRef } from "vue";
import type { WindowSettings } from "../../../shared/loadout-bridge";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";
import { useSavedPreference } from "./saved-preference";

const { visible } = defineProps<{ visible: boolean }>();
const bridge = useLoadoutBridge();
const announce = useAnnouncement();
const labels = {
  startWithWindows: "Start Loadout with Windows",
  minimiseToTray: "Minimise to tray",
  closeToTray: "Close to tray",
};
const keys = Object.keys(labels) as (keyof WindowSettings)[];
const { state, save } = useSavedPreference<WindowSettings>(
  () => visible,
  useTemplateRef("saveError"),
  {
    read: () => bridge.getWindowSettings(),
    write: (settings) => bridge.setWindowSettings(settings),
    saved(settings, previous) {
      for (const key of keys)
        if (settings[key] !== previous[key])
          announce(`${labels[key]} ${settings[key] ? "enabled" : "disabled"}.`);
    },
    describeLoadFailure: (message) => message,
    describeSaveFailure: (message, settings, previous) =>
      previous.startWithWindows && !settings.startWithWindows
        ? `${message} You can disable Loadout in Windows Settings under Startup apps.`
        : message,
  }
);

function toggle(
  settings: WindowSettings,
  key: keyof WindowSettings,
  event: Event
) {
  (event.target as HTMLInputElement).checked = settings[key];
  void save({ ...settings, [key]: !settings[key] }, event);
}
</script>

<template>
  <section class="settings-panel" aria-labelledby="general-heading">
    <h2 id="general-heading">General</h2>
    <template v-if="'value' in state">
      <label v-for="(label, key) in labels" :key="key" class="update-setting">
        {{ label }}
        <input
          type="checkbox"
          role="switch"
          class="target-switch"
          :checked="state.value[key]"
          :aria-disabled="state.kind === 'saving' || undefined"
          aria-describedby="tray-help"
          @change="toggle(state.value, key, $event)"
        />
      </label>
      <p
        v-if="state.kind === 'save-failed'"
        ref="saveError"
        role="alert"
        class="error-message"
      >
        {{ state.error }}
      </p>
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
    <p v-else role="alert" class="error-message">
      {{ state.error }}
    </p>
  </section>
</template>
