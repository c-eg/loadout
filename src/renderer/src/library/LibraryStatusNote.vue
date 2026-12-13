<script setup lang="ts">
import type { LibraryStatus } from "../../../shared/loadout-bridge";

defineProps<{
  status: LibraryStatus;
}>();
</script>

<template>
  <p v-if="status.kind === 'already-in-library'" class="in-library-note">
    Already in your Library
  </p>
  <p v-else-if="status.kind === 'name-conflict'" class="name-conflict-note">
    {{ status.explanation }}
  </p>
</template>
