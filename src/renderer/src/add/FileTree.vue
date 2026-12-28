<script setup lang="ts">
import OutlineIcon from "../icons/OutlineIcon.vue";
import type { FileTreeEntry } from "./file-tree";

defineProps<{ entries: FileTreeEntry[] }>();
</script>

<template>
  <ul class="file-tree">
    <li v-for="entry in entries" :key="entry.name">
      <template v-if="entry.kind === 'folder'">
        <div class="file-row muted">
          <OutlineIcon name="folder" />
          <code>{{ entry.name }}</code>
        </div>
        <FileTree :entries="entry.entries" />
      </template>
      <div v-else class="file-row">
        <OutlineIcon :name="entry.isScript ? 'script' : 'file'" />
        <code>{{ entry.name }}</code>
        <span v-if="entry.isScript" class="script-tag">Script</span>
      </div>
    </li>
  </ul>
</template>
