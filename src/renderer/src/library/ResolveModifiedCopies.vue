<script setup lang="ts">
import { computed } from "vue";
import type {
  LibrarySkill,
  TargetReference,
} from "../../../shared/loadout-bridge";
import { useLibrary } from "./library-store";
import { modifiedIn } from "./skill-targets";

const { skill, target } = defineProps<{
  skill: LibrarySkill;
  // Every AI tool it was modified in without one.
  target?: TargetReference;
}>();
const library = useLibrary();
const { busy } = library;
const copies = computed(() =>
  modifiedIn(skill).filter(({ id }) => !target || id === target.id)
);
</script>

<!-- Goes beside anything that says a copy was modified outside Loadout. -->
<template>
  <button
    v-if="copies.length"
    type="button"
    class="secondary-button small-button"
    :aria-label="`Resolve… ${skill.name}${target ? ` in ${target.name}` : ''}`"
    :aria-disabled="busy || undefined"
    @click="library.ask({ kind: 'resolve-modified', skill, copies })"
  >
    Resolve…
  </button>
</template>
