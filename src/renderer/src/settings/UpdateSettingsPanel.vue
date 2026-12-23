<script setup lang="ts">
import { computed, useId, useTemplateRef } from "vue";
import type { UpdateSettings } from "../../../shared/loadout-bridge";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";
import { useSavedPreference } from "./saved-preference";

const { visible } = defineProps<{ visible: boolean }>();
const bridge = useLoadoutBridge();
const announceFrequency = useAnnouncement();
const announceAutoApply = useAnnouncement();
const id = useId();
const frequencies = {
  daily: "Every day",
  "6h": "Every 6 hours",
  manual: "Only when I ask",
} satisfies Record<UpdateSettings["frequency"], string>;
const { state, save } = useSavedPreference<UpdateSettings>(
  () => visible,
  useTemplateRef("saveError"),
  {
    read: () => bridge.getUpdateSettings(),
    write: (settings) => bridge.setUpdateSettings(settings),
    saved(settings, previous) {
      if (settings.frequency !== previous.frequency)
        announceFrequency(
          `Saved. Checks for new versions: ${frequencies[settings.frequency]}.`
        );
      if (settings.autoApplyUpdates !== previous.autoApplyUpdates)
        announceAutoApply(
          settings.autoApplyUpdates
            ? "Saved. Loadout installs new versions."
            : "Saved. You choose which new versions to install."
        );
    },
    describeLoadFailure: (message) =>
      `Couldn't load update settings: ${message}`,
    describeSaveFailure: (message) =>
      `Couldn't save update settings: ${message}`,
  }
);
// A radio group shows the new choice at once.
const autoApply = computed(() => {
  if (state.value.kind === "saving") return state.value.next.autoApplyUpdates;
  return "value" in state.value && state.value.value.autoApplyUpdates;
});

function changeFrequency(settings: UpdateSettings, event: Event) {
  const select = event.target as HTMLSelectElement;
  const frequency = select.value as UpdateSettings["frequency"];
  select.value = settings.frequency;
  void save({ ...settings, frequency }, event);
}
</script>

<template>
  <div class="card">
    <template v-if="'value' in state">
      <div class="set-row">
        <label class="set-label" :for="`${id}-often`">
          <b>Check for new versions</b>
        </label>
        <select
          :id="`${id}-often`"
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
      </div>
      <div class="set-row">
        <div class="set-label">
          <b :id="`${id}-new`">When there’s a new version</b>
          <p :id="`${id}-help`" class="small muted">
            Copies you’ve edited are never overwritten without asking.
          </p>
        </div>
        <div
          class="segments"
          role="radiogroup"
          :aria-labelledby="`${id}-new`"
          :aria-describedby="`${id}-help`"
        >
          <label
            v-for="(label, choice) in {
              ask: 'Let me choose',
              install: 'Install it',
            }"
            :key="choice"
          >
            <input
              type="radio"
              :name="`${id}-apply`"
              :checked="autoApply === (choice === 'install')"
              :disabled="
                state.kind === 'saving' && autoApply !== (choice === 'install')
              "
              @change="
                save(
                  { ...state.value, autoApplyUpdates: choice === 'install' },
                  $event
                )
              "
            />
            <span>{{ label }}</span>
          </label>
        </div>
      </div>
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
