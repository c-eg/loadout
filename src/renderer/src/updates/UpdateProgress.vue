<script setup lang="ts">
import { computed } from "vue";
import type { LibrarySkill } from "../../../shared/loadout-bridge";
import { useLibrary } from "../library/library-store";

const { skill } = defineProps<{ skill: LibrarySkill }>();
const library = useLibrary();
const progress = computed(() => library.updateProgressOf(skill));
</script>

<!-- While the Skill updates, its progress takes the place of what is inside. -->
<template>
  <span class="update-progress">
    <span :class="{ 'behind-progress': progress }"><slot /></span>
    <span v-if="progress" class="skill-status">
      <progress
        v-if="progress.bar"
        :aria-label="'Updating ' + skill.name"
        :value="progress.bar.value"
        :max="progress.bar.max"
      />
      <span>{{ progress.label }}</span>
    </span>
  </span>
</template>
