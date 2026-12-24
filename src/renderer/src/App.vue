<script setup lang="ts">
import { provideAnnouncer } from "./announcements";
import AppShell from "./AppShell.vue";
import { useModalOpen } from "./dialogs/modal-state";

// Everything inside can announce, including the stores the shell provides.
const announcements = provideAnnouncer(useModalOpen());
</script>

<template>
  <AppShell :announcements="announcements" />
</template>
