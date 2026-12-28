<script setup lang="ts">
defineProps<{
  query: string;
  // The filter that could be hiding a match, if there is one.
  filter?: string;
}>();
const emit = defineEmits<{ clear: []; searchAll: [] }>();
</script>

<template>
  <div class="nothing">
    <h2>No Skills match “{{ query }}”</h2>
    <template v-if="filter">
      <p class="muted">
        This only looked at Skills that are
        {{ filter.charAt(0).toLowerCase() + filter.slice(1) }}.
      </p>
      <button type="button" class="secondary-button" @click="emit('searchAll')">
        Search every Skill
      </button>
    </template>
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
