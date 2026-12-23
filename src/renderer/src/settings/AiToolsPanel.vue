<script setup lang="ts">
import { computed } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import OutlineIcon from "../icons/OutlineIcon.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import { useLibrary } from "../library/library-store";
import { countOn } from "../library/skill-places";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { requestedState } from "../requested-state";
import PausedTag from "./PausedTag.vue";
import PauseNote from "./PauseNote.vue";

const { visible } = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ chooseSkills: [target: Target] }>();

const library = useLibrary();
const { state, skills, targets, busy } = library;
// A paused AI tool needs explaining even if it isn't installed.
const isHere = (target: Target) => target.detected || !!target.pause;
const here = computed(() => targets.value.filter(isHere));
const listed = computed(() => [
  ...here.value,
  ...targets.value.filter((target) => !isHere(target)),
]);

function about(target: Target) {
  if (target.pause) return "";
  if (!target.detected) return "Not installed";
  if (!target.enabled) return "Found on this computer";
  const count = countOn(skills.value, target);
  return count ? countLabel(count, "Skill") : "No Skills yet";
}

function toggle(target: Target, event: Event) {
  const enabled = requestedState(event, target.enabled);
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
    <p v-if="!here.length" class="set-row muted">
      No supported AI tools were found on this computer.
    </p>
    <ul>
      <li
        v-for="target in listed"
        :key="target.id"
        class="set-row"
        :class="{ absent: !isHere(target) }"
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
          v-if="
            target.detected &&
            target.enabled &&
            !target.managedSkillCount &&
            skills.length
          "
          type="button"
          class="primary-button small-button"
          :aria-label="`Choose Skills for ${target.name}`"
          @click="emit('chooseSkills', target)"
        >
          Choose Skills
        </button>
        <button
          v-if="target.detected"
          type="button"
          class="secondary-button small-button"
          :aria-label="`Open folder for ${target.name}`"
          :title="target.skillsFolder"
          @click="library.openTargetFolder(target)"
        >
          <OutlineIcon name="folder" />
          Open folder
        </button>
        <PausedTag v-if="target.pause" />
        <input
          v-else-if="target.detected"
          type="checkbox"
          role="switch"
          class="switch"
          :aria-label="`Manage Skills for ${target.name}`"
          :checked="target.enabled"
          :aria-disabled="busy || undefined"
          @change="toggle(target, $event)"
        />
        <PauseNote v-if="target.pause" :pause="target.pause" />
      </li>
    </ul>
  </div>
</template>
