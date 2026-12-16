<script setup lang="ts">
import OutlineIcon from "../icons/OutlineIcon.vue";

defineProps<{ status: "modified" | "missing" }>();
</script>

<template>
  <span class="copy-badge" :data-copy="status">
    <OutlineIcon :name="status" />
    {{ status === "modified" ? "Modified" : "Missing" }}
  </span>
</template>
