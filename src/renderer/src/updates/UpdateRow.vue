<script setup lang="ts">
import type { LibrarySkill } from "../../../shared/loadout-bridge";

defineProps<{ skill: LibrarySkill }>();
</script>

<!-- One Skill, anything to say about it and what the user can do. -->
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
