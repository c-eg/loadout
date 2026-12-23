<script setup lang="ts">
import { computed } from "vue";
import type { LibrarySkill } from "../../../shared/loadout-bridge";
import { isSameRepository } from "../../../shared/source-location";
import { countLabel } from "../count-label";
import { requestedState } from "../requested-state";
import { repositorySections } from "./skill-sections";

const { skills, busy } = defineProps<{
  skills: LibrarySkill[];
  label: string;
  busy?: boolean;
}>();
const chosen = defineModel<string[]>({ required: true });

const isChosen = (name: string) =>
  chosen.value.some((other) => isSameRepository(other, name));
// A repository chosen earlier may have no Skills in the Library for now.
const earlier = chosen.value;
const repositories = computed(() => {
  const listed = repositorySections(skills).map((section) => ({
    name: section.label,
    total: section.skills.length,
  }));
  const absent = earlier
    .filter((name) => !listed.some((it) => isSameRepository(it.name, name)))
    .map((name) => ({ name, total: 0 }));
  return [...listed, ...absent];
});

function toggle(name: string, event: Event) {
  const on = requestedState(event, isChosen(name));
  if (busy) return;
  const others = chosen.value.filter((other) => !isSameRepository(other, name));
  chosen.value = on ? [...others, name] : others;
}
</script>

<template>
  <div class="answer-list" role="group" :aria-label="label">
    <label v-for="{ name, total } in repositories" :key="name" class="tick-row">
      <input
        type="checkbox"
        :checked="isChosen(name)"
        :aria-disabled="busy || undefined"
        @change="toggle(name, $event)"
      />
      <b>{{ name }}</b>
      <span class="small muted">{{ countLabel(total, "Skill") }}</span>
    </label>
  </div>
</template>
