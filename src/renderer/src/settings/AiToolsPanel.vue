<script setup lang="ts">
import { computed } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import OutlineIcon from "../icons/OutlineIcon.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import { useLibrary } from "../library/library-store";
import { countOn, namesOf } from "../library/skill-places";
import LoadingSkeleton from "../LoadingSkeleton.vue";

const { visible } = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ chooseSkills: [target: Target] }>();

const library = useLibrary();
const { state, skills, targets, busy } = library;
// A paused AI tool needs explaining even if it isn't installed.
const listed = computed(() =>
  targets.value.filter((target) => target.detected || target.pause)
);
const others = computed(() =>
  targets.value.filter((target) => !target.detected && !target.pause)
);

function about(target: Target) {
  if (target.pause) return "";
  if (!target.enabled) return "Found on this computer";
  const count = countOn(skills.value, target);
  return count ? countLabel(count, "Skill") : "No Skills yet";
}

function toggle(target: Target, event: Event) {
  const control = event.target as HTMLInputElement;
  const enabled = control.checked;
  control.checked = target.enabled;
  if (!busy.value) library.setTargetEnabled(target, enabled);
}
</script>

<template>
  <LoadingSkeleton
    v-if="state.view === 'loading'"
    shape="targets"
    :visible="visible"
  />
  <div v-else-if="state.view === 'loaded'" class="card">
    <p v-if="!listed.length" class="set-row muted">
      No supported AI tools were found on this computer.
    </p>
    <ul>
      <li
        v-for="target in listed"
        :key="target.id"
        class="set-row"
        :aria-label="target.name"
      >
        <TargetIcon :id="target.id" />
        <div class="set-label">
          <b>{{ target.name }}</b>
          <span v-if="about(target)" class="small muted">{{
            about(target)
          }}</span>
        </div>
        <button
          v-if="target.enabled && !target.managedSkillCount && skills.length"
          type="button"
          class="secondary-button small-button"
          :aria-label="`Choose Skills for ${target.name}`"
          @click="emit('chooseSkills', target)"
        >
          Choose Skills
        </button>
        <button
          v-if="target.detected"
          type="button"
          class="quiet-button"
          :aria-label="`Open folder for ${target.name}`"
          @click="library.openTargetFolder(target)"
        >
          <OutlineIcon name="folder" />
          Open folder
        </button>
        <span v-if="target.pause" class="paused-tag">
          <OutlineIcon name="paused" />
          Paused
        </span>
        <input
          v-else
          type="checkbox"
          role="switch"
          class="switch"
          :aria-label="`Manage Skills for ${target.name}`"
          :checked="target.enabled"
          :aria-disabled="busy || undefined"
          @change="toggle(target, $event)"
        />
        <p v-if="target.pause" class="notice compact pause-note">
          <template
            v-for="(part, index) in target.pause.explanationParts"
            :key="index"
          >
            <template v-if="typeof part === 'string'">{{ part }}</template>
            <code v-else>{{ part.path }}</code>
          </template>
        </p>
      </li>
    </ul>
    <details v-if="others.length" class="card-more small muted">
      <summary>
        {{
          others.length === 1
            ? "1 more supported tool isn’t installed"
            : `${others.length} more supported tools aren’t installed`
        }}
      </summary>
      <p>{{ namesOf(others) }}</p>
    </details>
  </div>
</template>
