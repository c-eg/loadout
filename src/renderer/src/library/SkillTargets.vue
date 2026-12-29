<script setup lang="ts">
import { computed, useId } from "vue";
import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import TargetIcon from "../icons/TargetIcon.vue";
import { requestedState } from "../requested-state";
import { useLibrary } from "./library-store";
import ResolveModifiedCopies from "./ResolveModifiedCopies.vue";
import { copyIn, describeSharing, isOn, targetsWith } from "./skill-targets";

const { skill } = defineProps<{ skill: LibrarySkill }>();

const library = useLibrary();
const { targets, enabledTargets, busy } = library;
const headingId = useId();

function describeTarget(target: Target) {
  const copy = copyIn(skill, target);

  if (copy === "modified") {
    return "Modified outside Loadout";
  }

  const own = !copy && library.hasOwnVersion(skill.name, target);

  return own ? "Has its own version" : "";
}

const rows = computed(() =>
  enabledTargets.value.map((target) => ({
    target,
    on: isOn(skill, target),
    modified: copyIn(skill, target) === "modified",
    mark: describeTarget(target),
  }))
);
const sharing = computed(() =>
  describeSharing(
    enabledTargets.value.filter((target) => isOn(skill, target)),
    targets.value
  )
);

function toggle(target: Target, event: Event) {
  const active = requestedState(event, isOn(skill, target));

  if (!busy.value) {
    library.setSkillActive(skill, target, active);
  }
}

const offTargets = computed(() =>
  enabledTargets.value.filter((target) => !isOn(skill, target))
);
const syncedTargets = computed(() =>
  targetsWith(skill, enabledTargets.value, "synced")
);

function toggleAll(toSwitch: Target[], active: boolean) {
  if (!busy.value && toSwitch.length) {
    library.setSkillActiveEverywhere(skill, toSwitch, active);
  }
}
</script>

<template>
  <section :aria-labelledby="headingId">
    <div class="use-head">
      <h2 :id="headingId">Use it in</h2>
      <template v-if="enabledTargets.length > 1">
        <button
          type="button"
          class="secondary-button small-button"
          :aria-disabled="busy || !offTargets.length || undefined"
          @click="toggleAll(offTargets, true)"
        >
          Turn on all
        </button>
        <button
          type="button"
          class="secondary-button small-button"
          :aria-disabled="busy || !syncedTargets.length || undefined"
          @click="toggleAll(syncedTargets, false)"
        >
          Turn off all
        </button>
      </template>
    </div>
    <ul class="skill-targets">
      <li
        v-for="{ target, on, modified, mark } in rows"
        :key="target.id"
        class="skill-target skill-target-use"
      >
        <label :for="`${headingId}-${target.id}-switch`">
          <TargetIcon :id="target.id" />
          {{ target.name }}
          <span
            v-if="mark"
            :id="`${headingId}-${target.id}`"
            class="skill-status"
            :data-tone="modified ? 'modified' : undefined"
            >{{ mark }}</span
          >
        </label>
        <ResolveModifiedCopies :skill="skill" :target="target" />
        <input
          :id="`${headingId}-${target.id}-switch`"
          type="checkbox"
          role="switch"
          class="switch"
          :aria-label="target.name"
          :aria-describedby="mark ? `${headingId}-${target.id}` : undefined"
          :checked="on"
          :aria-disabled="busy || undefined"
          @change="toggle(target, $event)"
        />
      </li>
    </ul>
    <p v-for="{ lender, text } in sharing" :key="lender.id" class="small muted">
      {{ text }}
    </p>
  </section>
</template>
