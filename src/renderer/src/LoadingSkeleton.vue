<script setup lang="ts">
import { useAnnouncement } from "./announcements";

const messages = {
  library: "Opening your Library…",
  targets: "Looking for AI tools on this computer…",
  appearance: "Loading theme…",
  updates: "Loading…",
  github: "Checking sign-in…",
};
const rows = { library: 6, targets: 3, updates: 2, github: 1, appearance: 0 };
const { shape, visible } = defineProps<{
  shape: keyof typeof messages;
  visible: boolean;
}>();
useAnnouncement(() => (visible ? messages[shape] : undefined));
</script>

<template>
  <div class="skeleton" :data-shape="shape" aria-hidden="true">
    <div v-if="shape === 'appearance'" class="skeleton-control" />
    <div v-for="row in rows[shape]" :key="row" class="skeleton-row">
      <div class="skeleton-line" />
      <div class="skeleton-control" />
    </div>
  </div>
</template>
