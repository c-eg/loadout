<script setup lang="ts">
defineProps<{
  scriptFiles: string[];
}>();
</script>

<template>
  <div v-if="scriptFiles.length > 0" role="note" class="safety-notice">
    <p class="safety-notice-title">This Skill includes scripts</p>
    <p>
      AI tools that use this Skill may run these files on your computer. Only
      install Skills from Sources you trust.
    </p>
    <ul class="file-list" aria-label="Scripts">
      <li v-for="file in scriptFiles" :key="file">
        <code>{{ file }}</code>
      </li>
    </ul>
  </div>
</template>
