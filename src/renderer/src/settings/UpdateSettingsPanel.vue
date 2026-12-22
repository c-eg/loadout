<script setup lang="ts">
import { useTemplateRef } from "vue";
import type { UpdateSettings } from "../../../shared/loadout-bridge";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";
import { useSavedPreference } from "./saved-preference";

const { visible } = defineProps<{ visible: boolean }>();
const bridge = useLoadoutBridge();
const announceFrequency = useAnnouncement();
const announceAutoApply = useAnnouncement();
const frequencies = { manual: "Manual", "6h": "Every 6 hours", daily: "Daily" };
const { state, save } = useSavedPreference<UpdateSettings>(
  () => visible,
  useTemplateRef("saveError"),
  {
    read: () => bridge.getUpdateSettings(),
    write: (settings) => bridge.setUpdateSettings(settings),
    saved(settings, previous) {
      if (settings.frequency !== previous.frequency)
        announceFrequency(
          `Update check frequency saved. ${frequencies[settings.frequency]}.`
        );
      if (settings.autoApplyUpdates !== previous.autoApplyUpdates)
        announceAutoApply(
          `Auto-apply updates ${settings.autoApplyUpdates ? "enabled" : "disabled"}.`
        );
    },
    describeLoadFailure: (message) =>
      `Couldn't load update settings: ${message}`,
    describeSaveFailure: (message) =>
      `Couldn't save update settings: ${message}`,
  }
);

function currentBehaviour({ frequency, autoApplyUpdates }: UpdateSettings) {
  if (frequency === "manual") {
    return autoApplyUpdates
      ? "When I check, apply eligible updates automatically"
      : "Check only when I ask and let me apply updates";
  }
  const check = frequency === "6h" ? "Check every 6 hours" : "Check daily";
  return autoApplyUpdates
    ? `${check} and apply eligible updates automatically`
    : `${check} and let me apply updates`;
}

function changeFrequency(settings: UpdateSettings, event: Event) {
  const select = event.target as HTMLSelectElement;
  const frequency = select.value as UpdateSettings["frequency"];
  select.value = settings.frequency;
  void save({ ...settings, frequency }, event);
}

function toggleAutoApply(settings: UpdateSettings, event: Event) {
  const toggle = event.target as HTMLInputElement;
  toggle.checked = settings.autoApplyUpdates;
  void save({ ...settings, autoApplyUpdates: !toggle.checked }, event);
}
</script>

<template>
  <section class="settings-panel" aria-labelledby="updates-heading">
    <h2 id="updates-heading">Skill updates</h2>
    <template v-if="'value' in state">
      <label class="update-setting update-frequency">
        Update check frequency
        <select
          :value="state.value.frequency"
          :aria-disabled="state.kind === 'saving' || undefined"
          @change="changeFrequency(state.value, $event)"
        >
          <option
            v-for="(label, value) in frequencies"
            :key="value"
            :value="value"
          >
            {{ label }}
          </option>
        </select>
      </label>
      <div class="auto-apply-setting">
        <label class="update-setting">
          Auto-apply updates
          <input
            type="checkbox"
            class="target-switch"
            role="switch"
            :checked="state.value.autoApplyUpdates"
            :aria-disabled="state.kind === 'saving' || undefined"
            aria-describedby="auto-apply-help"
            @change="toggleAutoApply(state.value, $event)"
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
        <p id="auto-apply-help" class="screen-intro">
          {{ state.value.autoApplyUpdates ? "Loadout" : "If enabled, Loadout" }}
          automatically updates your Library and the copies it manages for your
          AI tools. It skips Modified copies so you can review your edits.
        </p>
      </div>
      <dl class="update-behaviour">
        <dt>Current behaviour</dt>
        <dd>{{ currentBehaviour(state.value) }}</dd>
      </dl>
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
