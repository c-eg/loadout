<script setup lang="ts">
import { outlineIcons, type OutlineIconName } from "./outline-icons";

defineProps<{ name: OutlineIconName }>();
</script>

<template>
  <svg
    class="icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path v-for="path in outlineIcons[name]" :key="path" :d="path" />
  </svg>
</template>
