<script setup lang="ts">
import { useId } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import TargetIcon from "../icons/TargetIcon.vue";
import { useLibrary } from "./library-store";
import { countOn } from "./skill-targets";

// Every Skill without one.
defineProps<{ current?: Target["id"] | "updates" }>();
const emit = defineEmits<{
  show: [targetId: Target["id"] | undefined];
  showUpdates: [];
}>();

const { skills, enabledTargets, newVersionCount } = useLibrary();
const headingId = useId();
const newVersionsId = useId();
</script>

<template>
  <nav class="side" aria-label="Skills by AI tool">
    <div class="side-list">
      <button
        type="button"
        class="side-item"
        :aria-current="current ? undefined : 'page'"
        @click="emit('show', undefined)"
      >
        <span>All Skills</span>
        <span class="side-count">{{ skills.length }}</span>
      </button>
      <button
        type="button"
        class="side-item"
        :aria-current="current === 'updates' ? 'page' : undefined"
        :aria-describedby="newVersionCount ? newVersionsId : undefined"
        @click="emit('showUpdates')"
      >
        <span>Updates</span>
        <template v-if="newVersionCount">
          <span class="nav-attention-dot" />
          <span class="side-count">{{ newVersionCount }}</span>
        </template>
      </button>
      <span :id="newVersionsId" hidden>
        {{ newVersionCount }}
        {{ newVersionCount === 1 ? "Skill has" : "Skills have" }} a new version
      </span>
      <h2 v-if="enabledTargets.length" :id="headingId" class="side-heading">
        AI tools
      </h2>
      <ul v-if="enabledTargets.length" :aria-labelledby="headingId">
        <li v-for="target in enabledTargets" :key="target.id">
          <button
            type="button"
            class="side-item"
            :aria-current="current === target.id ? 'page' : undefined"
            @click="emit('show', target.id)"
          >
            <TargetIcon :id="target.id" />
            <span>{{ target.name }}</span>
            <span class="side-count">{{ countOn(skills, target) }}</span>
          </button>
        </li>
      </ul>
    </div>
  </nav>
</template>
