<script setup lang="ts">
import type { LibrarySkill } from "../../../shared/loadout-bridge";

defineProps<{ skill: LibrarySkill }>();
</script>

<template>
  <li class="update-row" :aria-label="skill.name">
    <div class="update-line">
      <div class="update-what">
        <b>{{ skill.name }}</b>
        <p class="small muted">{{ skill.source.repository }}</p>
        <slot />
      </div>
      <slot name="actions" />
    </div>
  </li>
</template>
