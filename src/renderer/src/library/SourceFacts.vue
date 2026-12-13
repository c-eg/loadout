<script setup lang="ts">
import type { LinkedSource } from "../../../shared/loadout-bridge";
import { refLabel } from "./skill-source";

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
      <dd>{{ source.path }}</dd>
    </template>
    <dt>{{ source.ref.kind === "branch" ? "Branch" : "Pinned to" }}</dt>
    <dd>{{ refLabel(source.ref) }}</dd>
  </dl>
</template>
