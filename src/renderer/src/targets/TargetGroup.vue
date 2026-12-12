<script setup lang="ts">
import { useId } from "vue";
import type { Target } from "../../../shared/loadout-bridge";

defineProps<{
  title: string;
  targets: Target[];
  allowToggle: boolean;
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
    <h2 :id="headingId" class="target-group-title">{{ title }}</h2>
    <p v-if="targets.length === 0" class="target-group-empty">
      {{ emptyMessage }}
    </p>
    <ul v-else class="target-list">
      <li v-for="target in targets" :key="target.id" class="target-row">
        <div class="target-details">
          <span class="target-name">{{ target.name }}</span>
          <code class="target-path">{{ target.skillsDir }}</code>
          <p v-if="target.sharedSkillsNote" class="target-note">
            {{ target.sharedSkillsNote }}
          </p>
        </div>
        <input
          v-if="allowToggle"
          class="target-switch"
          type="checkbox"
          role="switch"
          :checked="target.enabled"
          :aria-label="`Enable ${target.name}`"
          @change="onSwitchChange(target, $event)"
        />
        <span v-else class="target-undetected">Not detected</span>
      </li>
    </ul>
  </section>
</template>
