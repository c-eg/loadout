<script setup lang="ts">
import { computed, useId } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import TargetIcon from "../icons/TargetIcon.vue";
import { useLibrary } from "../library/library-store";
import { describeSharing } from "../library/skill-places";
import type { ToolChoices } from "./tool-choices";

const { choices, receiving } = defineProps<{
  choices: ToolChoices;
  // The ticked AI tools that get at least one of the Skills.
  receiving: Target[];
}>();
const emit = defineEmits<{ showSettings: [] }>();

const { targets, enabledTargets } = useLibrary();
const { ticked, unticked, isTicked, tick, tickAll } = choices;
const headingId = useId();

const sharing = computed(() => describeSharing(receiving, targets.value));
const sharingId = ({ id }: Target) => `${headingId}-${id}-shared`;
function describedBy(target: Target) {
  return sharing.value.some(({ lender }) => lender.id === target.id)
    ? sharingId(target)
    : undefined;
}
</script>

<template>
  <section class="card" :aria-labelledby="headingId">
    <div class="card-head">
      <label v-if="enabledTargets.length > 2" class="tick-all">
        <input
          type="checkbox"
          aria-label="Select all AI tools"
          :checked="!unticked.length"
          :indeterminate="ticked.length > 0 && unticked.length > 0"
          @change="tickAll"
        />
      </label>
      <h2 :id="headingId">Turn on in</h2>
    </div>
    <div v-if="enabledTargets.length" class="tool-ticks">
      <label v-for="target in enabledTargets" :key="target.id">
        <input
          type="checkbox"
          :checked="isTicked(target)"
          :aria-label="target.name"
          :aria-describedby="describedBy(target)"
          @change="tick(target, ($event.target as HTMLInputElement).checked)"
        />
        <TargetIcon :id="target.id" />
        {{ target.name }}
      </label>
      <p
        v-for="{ lender, text } in sharing"
        :id="sharingId(lender)"
        :key="lender.id"
        class="small muted"
      >
        {{ text }}
      </p>
    </div>
    <div v-else class="no-tools small muted">
      <p>
        Loadout isn’t managing any AI tools yet, so these go in your Library
        only.
      </p>
      <button
        type="button"
        class="secondary-button small-button"
        @click="emit('showSettings')"
      >
        Choose AI tools
      </button>
    </div>
  </section>
</template>
