<script setup lang="ts">
import { onMounted, shallowRef } from "vue";
import type { UpdateSettings } from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";

defineProps<{ visible: boolean }>();
const bridge = useLoadoutBridge();
const announceFrequency = useAnnouncement();
const announceAutoApply = useAnnouncement();
const frequencies = { manual: "Manual", "6h": "Every 6 hours", daily: "Daily" };
type State =
  | { kind: "loading" }
  | { kind: "load-failed"; error: string }
  | { kind: "ready" | "saving"; settings: UpdateSettings }
  | { kind: "save-failed"; settings: UpdateSettings; error: string };
const state = shallowRef<State>({ kind: "loading" });

async function load() {
  state.value = { kind: "loading" };
  try {
    state.value = { kind: "ready", settings: await bridge.getUpdateSettings() };
  } catch (cause) {
    state.value = {
      kind: "load-failed",
      error: `Couldn't load update settings: ${messageOf(cause)}`,
    };
  }
}

onMounted(load);

// Settings is shown again, and a read that failed may work now.
function reload() {
  if (state.value.kind === "load-failed") void load();
}
defineExpose({ reload });

async function save(settings: UpdateSettings, next: UpdateSettings) {
  if (state.value.kind === "saving") return;
  state.value = { kind: "saving", settings };
  try {
    await bridge.setUpdateSettings(next);
    state.value = { kind: "ready", settings: next };
    if (settings.frequency !== next.frequency)
      announceFrequency(
        `Update check frequency saved. ${frequencies[next.frequency]}.`
      );
    if (settings.autoApplyUpdates !== next.autoApplyUpdates)
      announceAutoApply(
        `Auto-apply updates ${next.autoApplyUpdates ? "enabled" : "disabled"}.`
      );
  } catch (cause) {
    state.value = {
      kind: "save-failed",
      settings,
      error: `Couldn't save update settings: ${messageOf(cause)}`,
    };
  }
}

function changeFrequency(settings: UpdateSettings, event: Event) {
  const select = event.target as HTMLSelectElement;
  const frequency = select.value as UpdateSettings["frequency"];
  select.value = settings.frequency;
  void save(settings, { ...settings, frequency });
}

function toggleAutoApply(settings: UpdateSettings, event: Event) {
  const toggle = event.target as HTMLInputElement;
  toggle.checked = settings.autoApplyUpdates;
  void save(settings, { ...settings, autoApplyUpdates: !toggle.checked });
}
</script>

<template>
  <section class="settings-panel" aria-labelledby="updates-heading">
    <h2 id="updates-heading">Skill updates</h2>
    <template v-if="'settings' in state">
      <label class="update-setting">
        Update check frequency
        <select
          :value="state.settings.frequency"
          :aria-disabled="state.kind === 'saving' || undefined"
          @change="changeFrequency(state.settings, $event)"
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
      <div>
        <label class="update-setting">
          Auto-apply updates
          <input
            type="checkbox"
            class="target-switch"
            role="switch"
            :checked="state.settings.autoApplyUpdates"
            :aria-disabled="state.kind === 'saving' || undefined"
            aria-describedby="auto-apply-help"
            @change="toggleAutoApply(state.settings, $event)"
          />
        </label>
        <p id="auto-apply-help" class="screen-intro">
          When a check finds updates, Loadout automatically updates your Library
          and managed Skill copies in enabled Targets. It skips Modified copies
          so you can review your local changes.
        </p>
      </div>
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
