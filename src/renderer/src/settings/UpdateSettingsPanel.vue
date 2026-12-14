<script setup lang="ts">
import { onMounted, ref, shallowRef } from "vue";
import type { UpdateSettings } from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import { useLoadoutBridge } from "../loadout-bridge";

const bridge = useLoadoutBridge();
const settings = shallowRef<UpdateSettings>();
const saving = ref(false);
const error = ref("");

onMounted(async () => {
  try {
    settings.value = await bridge.getUpdateSettings();
  } catch (cause) {
    error.value = `Couldn't load update settings: ${messageOf(cause)}`;
  }
});

async function save(next: UpdateSettings) {
  saving.value = true;
  error.value = "";
  try {
    await bridge.setUpdateSettings(next);
    settings.value = next;
  } catch (cause) {
    error.value = `Couldn't save update settings: ${messageOf(cause)}`;
  } finally {
    saving.value = false;
  }
}

function changeFrequency(event: Event) {
  if (!settings.value) return;
  const select = event.target as HTMLSelectElement;
  const frequency = select.value as UpdateSettings["frequency"];
  select.value = settings.value.frequency;
  void save({ ...settings.value, frequency });
}

function toggleAutoApply(event: Event) {
  if (!settings.value) return;
  const toggle = event.target as HTMLInputElement;
  toggle.checked = settings.value.autoApplyUpdates;
  void save({ ...settings.value, autoApplyUpdates: !toggle.checked });
}
</script>

<template>
  <section class="settings-panel" aria-labelledby="updates-heading">
    <h2 id="updates-heading">Skill updates</h2>
    <template v-if="settings">
      <label class="update-setting">
        Update check frequency
        <select
          :value="settings.frequency"
          :disabled="saving"
          @change="changeFrequency"
        >
          <option value="manual">Manual</option>
          <option value="6h">Every 6 hours</option>
          <option value="daily">Daily</option>
        </select>
      </label>
      <div>
        <label class="update-setting">
          Auto-apply updates
          <input
            type="checkbox"
            class="target-switch"
            role="switch"
            :checked="settings.autoApplyUpdates"
            :disabled="saving"
            aria-describedby="auto-apply-help"
            @change="toggleAutoApply"
          />
        </label>
        <p id="auto-apply-help" class="screen-intro">
          When a check finds updates, loadout automatically updates your Library
          and managed Skill copies in enabled Targets. It skips Modified copies
          so you can review your local changes.
        </p>
      </div>
    </template>
    <p v-if="error" role="alert" class="error-message">{{ error }}</p>
  </section>
</template>
