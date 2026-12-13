<script setup lang="ts">
import { useId } from "vue";
import type { Target } from "../../../shared/loadout-bridge";

defineProps<{
  title: string;
  targets: Target[];
  variant: "detected" | "undetected";
  emptyMessage?: string;
}>();

const emit = defineEmits<{
  toggle: [target: Target, enabled: boolean];
}>();

function onSwitchChange(target: Target, event: Event) {
  const targetSwitch = event.target as HTMLInputElement;
  const requestedEnabled = targetSwitch.checked;
  targetSwitch.checked = target.enabled;
  emit("toggle", target, requestedEnabled);
}

const headingId = useId();
</script>

<template>
  <section class="target-group" :aria-labelledby="headingId">
    <h2 :id="headingId">{{ title }}</h2>
    <p v-if="targets.length === 0" class="target-group-empty">
      {{ emptyMessage }}
    </p>
    <ul v-else class="target-list">
      <li
        v-for="target in targets"
        :key="target.id"
        class="target-row"
        :aria-label="target.name"
      >
        <div class="target-details">
          <span class="target-name">{{ target.name }}</span>
          <code class="target-path">{{ target.skillsFolder }}</code>
          <p v-if="target.sharedSkillsNote" class="target-note">
            {{ target.sharedSkillsNote }}
          </p>
          <p v-if="target.pause" class="target-pause-note">
            {{ target.pause.explanation }}
          </p>
        </div>
        <span v-if="target.pause" class="target-paused">Paused</span>
        <span v-else-if="variant === 'undetected'" class="target-undetected">
          Not detected
        </span>
        <input
          v-else
          class="target-switch"
          type="checkbox"
          role="switch"
          :checked="target.enabled"
          :aria-label="`Enable ${target.name}`"
          @change="onSwitchChange(target, $event)"
        />
      </li>
    </ul>
  </section>
</template>
