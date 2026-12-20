<script setup lang="ts">
import type { Target } from "../../../shared/loadout-bridge";

defineProps<{ targets: Target[]; idPrefix: string }>();
</script>

<template>
  <template v-for="target in targets" :key="target.id">
    <p
      v-if="target.sharedSkillsNote"
      :id="idPrefix + target.id"
      class="target-note"
    >
      {{ target.sharedSkillsNote }}
    </p>
  </template>
</template>
