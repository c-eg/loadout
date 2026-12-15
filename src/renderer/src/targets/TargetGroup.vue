<script setup lang="ts">
import { useId } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import OutlineIcon from "../icons/OutlineIcon.vue";

defineProps<{
  title: string;
  targets: Target[];
  variant: "detected" | "undetected";
  emptyMessage?: string;
  busy?: boolean;
}>();

const emit = defineEmits<{
  toggle: [target: Target, enabled: boolean];
  removeManagedSkills: [target: Target];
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
            <template
              v-for="(part, index) in target.pause.explanationParts"
              :key="index"
            >
              <template v-if="typeof part === 'string'">{{ part }}</template>
              <code v-else>{{ part.path }}</code>
            </template>
          </p>
        </div>
        <span v-if="target.pause" class="target-paused">
          <OutlineIcon name="paused" />
          Paused
        </span>
        <span v-else-if="variant === 'undetected'" class="target-undetected">
          Not detected
        </span>
        <div v-else class="target-actions">
          <button
            v-if="target.enabled && target.managedSkillCount > 0"
            type="button"
            class="secondary-button"
            :disabled="busy"
            @click="emit('removeManagedSkills', target)"
          >
            <OutlineIcon name="trash" />
            Remove all managed skills
          </button>
          <input
            class="target-switch"
            type="checkbox"
            role="switch"
            :checked="target.enabled"
            :disabled="busy"
            :aria-label="`Enable ${target.name}`"
            @change="onSwitchChange(target, $event)"
          />
        </div>
      </li>
    </ul>
  </section>
</template>
