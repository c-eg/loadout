<script setup lang="ts">
import OutlineIcon from "../../icons/OutlineIcon.vue";

// Whether nothing else is on the page, such as Skills added outside Loadout.
defineProps<{ alone: boolean }>();
const emit = defineEmits<{ add: [] }>();
const layer =
  "M128 10 222 57Q230 61 222 65L128 112Q120 116 112 112L18 65Q10 61 18 57L112 10Q120 6 128 10Z";
</script>

<!-- The Library's own icon, with a layer still to add. -->
<template>
  <div class="empty-library" :class="{ alone }">
    <svg
      v-if="alone"
      class="empty-picture"
      viewBox="0 0 240 208"
      aria-hidden="true"
      focusable="false"
    >
      <path :d="layer" transform="translate(0 88)" />
      <path :d="layer" transform="translate(0 56)" />
      <g class="next-layer">
        <path :d="layer" />
        <path d="M98 61h44M120 50v22" />
      </g>
    </svg>
    <h2>Your Library is empty</h2>
    <button type="button" class="primary-button" @click="emit('add')">
      <OutlineIcon name="add" />Add Skills
    </button>
  </div>
</template>
