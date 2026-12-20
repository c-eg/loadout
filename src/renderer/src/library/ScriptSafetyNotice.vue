<script setup lang="ts">
defineProps<{
  scriptFiles: string[];
  compact?: boolean;
}>();
</script>

<template>
  <div
    v-if="scriptFiles.length"
    role="note"
    :class="compact ? 'script-details' : 'safety-notice'"
  >
    <p v-if="!compact" class="safety-notice-title">
      This Skill includes scripts
    </p>
    <p>
      <template v-if="!compact">
        AI tools that use this Skill may run these files on your computer.
      </template>
      Only install Skills from Sources you trust.
    </p>
    <ul class="file-list" aria-label="Scripts">
      <li v-for="file in scriptFiles" :key="file">
        <code>{{ file }}</code>
      </li>
    </ul>
  </div>
</template>
