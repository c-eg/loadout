<script setup lang="ts">
import { computed, useId, useTemplateRef } from "vue";
import type { Appearance } from "../../../shared/loadout-bridge";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import ZoomSetting from "./ZoomSetting.vue";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";
import { useSavedPreference } from "./saved-preference";

const { visible } = defineProps<{ visible: boolean }>();
const bridge = useLoadoutBridge();
const announce = useAnnouncement();
const labelId = useId();
const labels = {
  system: "System",
  light: "Light",
  dark: "Dark",
} satisfies Record<Appearance, string>;
const { state, save } = useSavedPreference<Appearance>(
  () => visible,
  useTemplateRef("saveError"),
  {
    read: () => bridge.getAppearance(),
    write: (choice) => bridge.setAppearance(choice),
    saved: (choice) => announce(`Theme saved. ${labels[choice]}.`),
    describeLoadFailure: (message) => `Couldn't load theme: ${message}`,
    describeSaveFailure: (message) => `Couldn't save theme: ${message}`,
  }
);
// A radio group shows the new choice at once.
const selected = computed(() => {
  if (state.value.kind === "saving") {
    return state.value.next;
  }

  return "value" in state.value ? state.value.value : undefined;
});
</script>

<template>
  <div class="card">
    <div class="set-row">
      <div class="set-label">
        <b :id="labelId">Theme</b>
      </div>
      <div
        v-if="selected"
        class="segments"
        role="radiogroup"
        :aria-labelledby="labelId"
      >
        <label v-for="(label, choice) in labels" :key="choice">
          <input
            type="radio"
            name="appearance"
            :value="choice"
            :checked="selected === choice"
            :aria-disabled="state.kind === 'saving' || undefined"
            @click="state.kind === 'saving' && $event.preventDefault()"
            @change="save(choice, $event)"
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
    <p
      v-if="'error' in state"
      ref="saveError"
      role="alert"
      class="error-message"
    >
      {{ state.error }}
    </p>
    <ZoomSetting />
  </div>
</template>
