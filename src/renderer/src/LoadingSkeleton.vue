<script setup lang="ts">
import { useAnnouncement } from "./announcements";

const messages = {
  library: "Opening your Library…",
  targets: "Looking for AI tools on this computer…",
  appearance: "Loading appearance…",
  updates: "Loading update settings…",
  github: "Checking sign-in…",
};
const { shape, visible } = defineProps<{
  shape: keyof typeof messages;
  visible: boolean;
}>();
useAnnouncement(() => (visible ? messages[shape] : undefined));
</script>

<template>
  <div class="skeleton" :data-shape="shape" aria-hidden="true">
    <template v-if="shape === 'library' || shape === 'targets'">
      <div v-if="shape === 'library'" class="library-filters">
        <div class="library-filter-row">
          <div class="skeleton-heading" />
          <div class="skeleton-control" />
        </div>
        <div class="library-filter-row">
          <div v-for="pill in 3" :key="pill" class="skeleton-pill" />
        </div>
      </div>
      <div v-else class="skeleton-heading" />
      <div class="skeleton-list">
        <div v-for="row in 4" :key="row" class="skeleton-row">
          <div class="skeleton-line" />
          <div v-if="shape === 'targets'" class="skeleton-path" />
          <div class="skeleton-control" />
        </div>
      </div>
    </template>
    <div v-else-if="shape === 'appearance'" class="skeleton-control" />
    <template v-else-if="shape === 'updates'">
      <div class="update-setting">
        <div class="skeleton-line" />
        <div class="skeleton-control" />
      </div>
      <div class="update-setting">
        <div class="skeleton-line" />
        <div class="skeleton-switch" />
      </div>
      <div class="skeleton-line" />
    </template>
    <template v-else>
      <div class="skeleton-line" />
      <div class="skeleton-line" />
      <div class="skeleton-control" />
    </template>
  </div>
</template>
