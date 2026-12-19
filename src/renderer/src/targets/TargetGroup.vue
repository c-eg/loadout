<script setup lang="ts">
import { useId } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { formatManagedSkillCount } from "./format-managed-skill-count";
import TargetActionsMenu from "./TargetActionsMenu.vue";

const props = defineProps<{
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
  if (props.busy) return;
  emit("toggle", target, requestedEnabled);
}

const headingId = useId();
const notePrefix = useId();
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
          <code class="target-path" :title="target.skillsFolder">{{
            target.skillsFolder
          }}</code>
          <p
            v-if="target.sharedSkillsNote"
            :id="notePrefix + target.id"
            class="target-note"
          >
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
          <span class="target-skill-count">
            {{ formatManagedSkillCount(target.managedSkillCount) }}
          </span>
          <div class="target-controls">
            <input
              class="target-switch"
              type="checkbox"
              role="switch"
              :checked="target.enabled"
              :aria-disabled="busy || undefined"
              :aria-label="`Enable ${target.name}`"
              :aria-describedby="
                target.sharedSkillsNote ? notePrefix + target.id : undefined
              "
              @change="onSwitchChange(target, $event)"
            />
            <!-- Holds the ⋯ button's place so switches line up across rows. -->
            <div class="target-menu-slot">
              <TargetActionsMenu
                v-if="target.enabled && target.managedSkillCount > 0"
                :target-name="target.name"
                :disabled="busy"
                @remove-managed-skills="emit('removeManagedSkills', target)"
              />
            </div>
          </div>
        </div>
      </li>
    </ul>
  </section>
</template>
