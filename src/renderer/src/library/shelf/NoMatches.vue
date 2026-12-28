<script setup lang="ts">
defineProps<{
  query: string;
  // Whether the filter is hiding a match.
  hidden: boolean;
}>();
const emit = defineEmits<{ clear: []; searchAll: [] }>();
</script>

<template>
  <div class="nothing">
    <h2>No Skills {{ hidden ? "here " : "" }}match “{{ query }}”</h2>
    <button
      v-if="hidden"
      type="button"
      class="secondary-button"
      @click="emit('searchAll')"
    >
      Search every Skill
    </button>
    <button
      v-else
      type="button"
      class="secondary-button"
      @click="emit('clear')"
    >
      Clear search
    </button>
  </div>
</template>
