<script setup lang="ts">
import { computed } from "vue";
import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import OutlineIcon from "../icons/OutlineIcon.vue";

const props = defineProps<{
  skill: LibrarySkill;
  enabledTargets: Target[];
  busy: boolean;
  checking: boolean;
}>();

const emit = defineEmits<{
  toggle: [target: Target, active: boolean];
  remove: [];
  update: [];
  viewChanges: [];
  discardChanges: [target: Target];
  keepLocalCopy: [target: Target];
  restore: [target: Target];
}>();

const driftedCopies = computed(() =>
  props.enabledTargets.flatMap((target) => {
    const copy = props.skill.activeTargets.find(
      (active) => active.id === target.id
    )?.copy;
    return copy === "modified" || copy === "missing" ? [{ target, copy }] : [];
  })
);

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
  <li class="skill-row managed-skill-row" :aria-label="skill.name">
    <div class="skill-summary">
      <div class="skill-details">
        <span class="skill-name">{{ skill.name }}</span>
        <p class="skill-description">{{ skill.description }}</p>
        <span class="skill-source">
          From <span>{{ skill.source.repository }}</span>
        </span>
        <code v-if="skill.source.path !== ''" class="skill-folder">
          {{ skill.source.path }}
        </code>
        <div v-if="skill.update?.kind === 'available'" class="update-actions">
          <span class="update-badge">
            <OutlineIcon name="update" />
            Update available
          </span>
          <a
            v-if="skill.update.compareUrl"
            :href="skill.update.compareUrl"
            @click.prevent="emit('viewChanges')"
          >
            View changes
            <OutlineIcon name="external-link" />
          </a>
          <button
            type="button"
            class="secondary-button"
            :disabled="busy || checking"
            @click="emit('update')"
          >
            <OutlineIcon name="update" />
            Update
          </button>
        </div>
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
          <OutlineIcon name="trash" />
          Remove from Library
        </button>
      </div>
    </div>
    <p
      v-if="skill.update?.kind === 'unavailable'"
      class="copy-notice copy-notice-message"
    >
      <span class="copy-badge">
        <OutlineIcon name="warning" />
        Source unavailable
      </span>
      {{ skill.update.reason }}
    </p>
    <div
      v-for="{ target, copy } in driftedCopies"
      :key="target.id"
      role="group"
      class="copy-notice"
      :data-copy="copy"
      :aria-label="`${skill.name} in ${target.name}`"
    >
      <template v-if="copy === 'modified'">
        <p class="copy-notice-message">
          <span class="copy-badge">
            <OutlineIcon name="modified" />
            Modified
          </span>
          {{ target.name }}'s copy has changes made outside Loadout.
        </p>
        <div class="copy-notice-actions">
          <button
            type="button"
            class="secondary-button"
            :disabled="busy"
            @click="emit('discardChanges', target)"
          >
            Discard changes
          </button>
          <button
            type="button"
            class="secondary-button"
            :disabled="busy"
            @click="emit('keepLocalCopy', target)"
          >
            Keep local copy (stop managing)
          </button>
        </div>
      </template>
      <template v-else>
        <p class="copy-notice-message">
          <span class="copy-badge">
            <OutlineIcon name="missing" />
            Missing
          </span>
          {{ target.name }}'s copy was deleted outside Loadout.
        </p>
        <div class="copy-notice-actions">
          <button
            type="button"
            class="secondary-button"
            :disabled="busy"
            @click="emit('restore', target)"
          >
            Restore
          </button>
          <button
            type="button"
            class="secondary-button"
            :disabled="busy"
            @click="emit('toggle', target, false)"
          >
            Turn off for this Target
          </button>
        </div>
      </template>
    </div>
  </li>
</template>
