<script setup lang="ts">
import type { Target } from "../../../shared/loadout-bridge";

defineProps<{ pause: NonNullable<Target["pause"]> }>();
</script>

<template>
  <p class="notice compact pause-note">
    <template v-for="(part, index) in pause.explanationParts" :key="index">
      <template v-if="typeof part === 'string'">{{ part }}</template>
      <code v-else>{{ part.path }}</code>
    </template>
  </p>
</template>
