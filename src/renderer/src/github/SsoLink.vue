<script setup lang="ts">
import GitHubLink from "./GitHubLink.vue";

defineProps<{
  url: string | undefined;
  // Which one it is for, if there can be several.
  skillName?: string;
}>();
</script>

<template>
  <GitHubLink v-if="url" :url="url">
    Authorize GitHub CLI
    <span v-if="skillName" class="visually-hidden">for {{ skillName }}</span>
  </GitHubLink>
</template>
