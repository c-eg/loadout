<script setup lang="ts">
import { useId, useTemplateRef } from "vue";
import type { WindowSettings } from "../../../shared/loadout-bridge";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";
import { useSavedPreference } from "./saved-preference";

const { visible } = defineProps<{ visible: boolean }>();
const bridge = useLoadoutBridge();
const announce = useAnnouncement();
const helpId = useId();
const rows = {
  startWithWindows: {
    label: "Start Loadout with Windows",
    help: "Opens quietly in the tray.",
  },
  minimiseToTray: {
    label: "Minimise to tray",
    help: "Minimising takes Loadout off the taskbar.",
  },
  closeToTray: {
    label: "Close to tray",
    help: "Closing the window keeps Loadout running, so update checks carry on. Right-click the tray icon to exit.",
  },
} satisfies Record<keyof WindowSettings, { label: string; help: string }>;
const keys = Object.keys(rows) as (keyof WindowSettings)[];
const { state, save } = useSavedPreference<WindowSettings>(
  () => visible,
  useTemplateRef("saveError"),
  {
    read: () => bridge.getWindowSettings(),
    write: (settings) => bridge.setWindowSettings(settings),
    saved(settings, previous) {
      for (const key of keys)
        if (settings[key] !== previous[key])
          announce(
            `${rows[key].label} ${settings[key] ? "enabled" : "disabled"}.`
          );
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
  <div class="card">
    <template v-if="'value' in state">
      <label v-for="(row, key) in rows" :key="key" class="set-row">
        <span class="set-label">
          <b>{{ row.label }}</b>
          <span :id="`${helpId}-${key}`" class="small muted">{{
            row.help
          }}</span>
        </span>
        <input
          type="checkbox"
          role="switch"
          class="switch"
          :aria-label="row.label"
          :aria-describedby="`${helpId}-${key}`"
          :checked="state.value[key]"
          :aria-disabled="state.kind === 'saving' || undefined"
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
    </template>
    <LoadingSkeleton
      v-else-if="state.kind === 'loading'"
      shape="updates"
      :visible="visible"
    />
    <p v-else role="alert" class="error-message">
      {{ state.error }}
    </p>
  </div>
</template>
