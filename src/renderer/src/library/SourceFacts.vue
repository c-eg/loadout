<script setup lang="ts">
import type { LinkedSource } from "../../../shared/loadout-bridge";

defineProps<{
  source: LinkedSource;
}>();
</script>

<template>
  <dl class="skill-facts">
    <dt>Source</dt>
    <dd>{{ source.repository }}</dd>
    <template v-if="source.path !== ''">
      <dt>Folder</dt>
      <dd>
        <code>{{ source.path }}</code>
      </dd>
    </template>
    <dt>Branch</dt>
    <dd>{{ source.branch }}</dd>
  </dl>
</template>
