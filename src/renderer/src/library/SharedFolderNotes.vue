<script setup lang="ts">
import type { Target } from "../../../shared/loadout-bridge";

defineProps<{
  targets: Target[];
  noteId: (target: Target) => string | undefined;
}>();
</script>

<template>
  <template v-for="target in targets" :key="target.id">
    <p v-if="target.sharedSkillsNote" :id="noteId(target)" class="target-note">
      {{ target.sharedSkillsNote }}
    </p>
  </template>
</template>
