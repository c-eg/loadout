<script setup lang="ts">
import type { LibrarySkill } from "../../../shared/loadout-bridge";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useLibrary } from "../library/library-store";
import { hasAvailableUpdate } from "../library/skill-status";

const { skill } = defineProps<{ skill: LibrarySkill }>();
const library = useLibrary();
</script>

<template>
  <a
    v-if="hasAvailableUpdate(skill) && skill.update.compareUrl"
    :href="skill.update.compareUrl"
    @click.prevent="library.openChanges(skill)"
  >
    See what changed
    <span class="visually-hidden">in {{ skill.name }} (opens in browser)</span>
    <OutlineIcon name="external-link" />
  </a>
</template>
