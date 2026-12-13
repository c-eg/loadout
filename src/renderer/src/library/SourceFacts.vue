<script setup lang="ts">
import type { SkillSource } from "../../../shared/loadout-bridge";
import { refName } from "./skill-source";

defineProps<{
  source: Pick<SkillSource, "repository" | "path" | "ref">;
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
    <dd>{{ refName(source.ref) }}</dd>
  </dl>
</template>
