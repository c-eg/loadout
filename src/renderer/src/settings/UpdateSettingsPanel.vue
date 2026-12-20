<script setup lang="ts">
import { nextTick, onMounted, shallowRef, useTemplateRef } from "vue";
import type { UpdateSettings } from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";

defineProps<{ visible: boolean }>();
const bridge = useLoadoutBridge();
const saveError = useTemplateRef("saveError");
const announceFrequency = useAnnouncement();
const announceAutoApply = useAnnouncement();
const frequencies = { manual: "Manual", "6h": "Every 6 hours", daily: "Daily" };
type State =
  | { kind: "loading" }
  | { kind: "load-failed"; error: string }
  | { kind: "ready" | "saving"; settings: UpdateSettings }
  | { kind: "save-failed"; settings: UpdateSettings; error: string };
const state = shallowRef<State>({ kind: "loading" });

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

async function save(
  settings: UpdateSettings,
  next: UpdateSettings,
  control: HTMLElement
) {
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
    await nextTick();
    // At high zoom a long error may not fit alongside the focused control.
    if (document.activeElement === control) {
      saveError.value?.scrollIntoView?.({ block: "nearest" });
      control.scrollIntoView?.({ block: "nearest" });
    }
  }
}

function changeFrequency(settings: UpdateSettings, event: Event) {
  const select = event.target as HTMLSelectElement;
  const frequency = select.value as UpdateSettings["frequency"];
  select.value = settings.frequency;
  void save(settings, { ...settings, frequency }, select);
}

function toggleAutoApply(settings: UpdateSettings, event: Event) {
  const toggle = event.target as HTMLInputElement;
  toggle.checked = settings.autoApplyUpdates;
  void save(
    settings,
    { ...settings, autoApplyUpdates: !toggle.checked },
    toggle
  );
}
</script>

<template>
  <section class="settings-panel" aria-labelledby="updates-heading">
    <h2 id="updates-heading">Skill updates</h2>
    <template v-if="'settings' in state">
      <label class="update-setting update-frequency">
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
      <div class="auto-apply-setting">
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
        <p
          v-if="state.kind === 'save-failed'"
          ref="saveError"
          role="alert"
          class="error-message"
        >
          {{ state.error }}
        </p>
        <p id="auto-apply-help" class="screen-intro">
          {{
            state.settings.autoApplyUpdates ? "Loadout" : "If enabled, Loadout"
          }}
          automatically updates your Library and the copies it manages for your
          AI tools. It skips Modified copies so you can review your edits.
        </p>
      </div>
      <dl class="update-behaviour">
        <dt>Current behaviour</dt>
        <dd>{{ currentBehaviour(state.settings) }}</dd>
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
