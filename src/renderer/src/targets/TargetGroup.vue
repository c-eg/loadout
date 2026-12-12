<script setup lang="ts">
import { useId } from "vue";
import type { Target } from "../../../shared/loadout-bridge";

defineProps<{
  title: string;
  targets: Target[];
  allowToggle: boolean;
  allowRemove?: boolean;
  emptyMessage?: string;
}>();

const emit = defineEmits<{
  toggle: [target: Target, enabled: boolean];
  remove: [target: Target];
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
          <p
            v-if="target.kind === 'built-in' && target.sharedSkillsNote"
            class="target-note"
          >
            {{ target.sharedSkillsNote }}
          </p>
        </div>
        <div class="target-actions">
          <button
            v-if="allowRemove"
            type="button"
            class="button button-secondary"
            :aria-label="`Remove ${target.name}`"
            @click="emit('remove', target)"
          >
            Remove
          </button>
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
        </div>
      </li>
    </ul>
    <slot />
  </section>
</template>
