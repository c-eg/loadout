<script setup lang="ts">
import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import { refLabel } from "./skill-source";

const props = defineProps<{
  skill: LibrarySkill;
  enabledTargets: Target[];
  busy: boolean;
}>();

const emit = defineEmits<{
  toggle: [target: Target, active: boolean];
  remove: [];
}>();

function isActiveIn(target: Target): boolean {
  return props.skill.activeTargets.some((active) => active.id === target.id);
}

function onSwitchChange(target: Target, event: Event) {
  const targetSwitch = event.target as HTMLInputElement;
  const requestedActive = targetSwitch.checked;
  targetSwitch.checked = isActiveIn(target);
  emit("toggle", target, requestedActive);
}
</script>

<template>
  <li class="skill-row" :aria-label="skill.name">
    <div class="skill-details">
      <span class="skill-name">
        {{ skill.name }}
        <span v-if="skill.source.ref.kind === 'pinned'" class="pinned-badge">
          Pinned to {{ refLabel(skill.source.ref) }}
        </span>
      </span>
      <p class="skill-description">{{ skill.description }}</p>
      <span class="skill-source">
        From <span>{{ skill.source.repository }}</span>
      </span>
      <code v-if="skill.source.path !== ''" class="skill-folder">
        {{ skill.source.path }}
      </code>
    </div>
    <div class="skill-controls">
      <fieldset
        v-if="enabledTargets.length > 0"
        class="skill-targets"
        :disabled="busy"
      >
        <legend class="skill-targets-legend">Active in</legend>
        <label
          v-for="target in enabledTargets"
          :key="target.id"
          class="skill-target-option"
        >
          <input
            class="target-switch"
            type="checkbox"
            role="switch"
            :checked="isActiveIn(target)"
            @change="onSwitchChange(target, $event)"
          />
          {{ target.name }}
        </label>
      </fieldset>
      <span v-if="skill.activeTargets.length === 0" class="skill-parked">
        Not active in any Target
      </span>
      <button
        type="button"
        class="secondary-button"
        :disabled="busy"
        @click="emit('remove')"
      >
        Remove from Library
      </button>
    </div>
  </li>
</template>
