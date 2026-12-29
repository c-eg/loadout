<script setup lang="ts">
import { computed, useId } from "vue";
import type { LibrarySkill, Target } from "../../../../shared/loadout-bridge";
import { requestedState } from "../../requested-state";
import { useLibrary } from "../library-store";
import ResolveModifiedCopies from "../ResolveModifiedCopies.vue";
import {
  isOn,
  statusEverywhere,
  statusIn,
  type StatusLabel,
} from "../skill-targets";
import SkillLink from "./SkillLink.vue";

const { skill, target, resolvable } = defineProps<{
  skill: LibrarySkill;
  // The AI tool its switch is for. No switch without one.
  target?: Target;
  // Without one, whether to offer an answer for all its modified copies together.
  resolvable?: boolean;
}>();
const emit = defineEmits<{ open: [] }>();

const library = useLibrary();
const { enabledTargets, busy } = library;
const statusId = useId();
const status = computed((): StatusLabel | undefined =>
  target
    ? statusIn(
        skill,
        target,
        enabledTargets.value,
        library.hasOwnVersion(skill.name, target)
      )
    : statusEverywhere(skill, enabledTargets.value)
);

function toggle(event: Event) {
  if (!target) {
    return;
  }

  const active = requestedState(event, isOn(skill, target));

  if (!busy.value) {
    library.setSkillActive(skill, target, active);
  }
}
</script>

<template>
  <li class="skill-row" :aria-label="skill.name" :data-skill="skill.name">
    <SkillLink
      :name="skill.name"
      :description="skill.description"
      :status="status"
      :status-id="statusId"
      :chevron="!target && !resolvable"
      @open="emit('open')"
    />
    <ResolveModifiedCopies
      v-if="target || resolvable"
      :skill="skill"
      :target="target"
    />
    <input
      v-if="target"
      type="checkbox"
      role="switch"
      class="switch"
      :aria-label="`${skill.name} in ${target.name}`"
      :aria-describedby="status ? statusId : undefined"
      :checked="isOn(skill, target)"
      :aria-disabled="busy || undefined"
      @change="toggle"
    />
  </li>
</template>
