<script setup lang="ts">
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useLibrary } from "../library/library-store";

defineProps<{ url: string }>();
const { openGitHubPage } = useLibrary();
</script>

<template>
  <a :href="url" @click.prevent="openGitHubPage(url)">
    <slot />
    <span class="visually-hidden">(opens in browser)</span>
    <OutlineIcon name="external-link" />
  </a>
</template>
