<script setup lang="ts">
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useLibrary } from "./library-store";

defineProps<{ message: string }>();
const emit = defineEmits<{ retry: [] }>();

const library = useLibrary();
</script>

<template>
  <div role="alert" class="error-message">
    <p>{{ message }}</p>
    <div class="notice-actions">
      <button
        type="button"
        class="secondary-button small-button"
        @click="library.openDataFolder"
      >
        <OutlineIcon name="folder" />
        Open folder
      </button>
      <button
        type="button"
        class="secondary-button small-button"
        @click="emit('retry')"
      >
        Try again
      </button>
    </div>
  </div>
</template>
