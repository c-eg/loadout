<script setup lang="ts">
import { computed } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import TargetIcon from "../icons/TargetIcon.vue";
import { useLibrary } from "../library/library-store";
import { namesOf } from "../library/skill-targets";
import { requestedState } from "../requested-state";
import PausedTag from "../settings/PausedTag.vue";
import PauseNote from "../settings/PauseNote.vue";

defineProps<{ questionId: string }>();
const emit = defineEmits<{ next: [] }>();

const library = useLibrary();
const { targets, busy } = library;

const detected = computed(() =>
  targets.value.filter((target) => target.detected && !target.pause)
);
const paused = computed(() => targets.value.filter(({ pause }) => pause));
const many = computed(() => detected.value.length > 5);
const ticked = computed(() => detected.value.filter(({ enabled }) => enabled));
const allTicked = computed(() => ticked.value.length === detected.value.length);
// With no AI tool to tick, there's no question to skip.
const unanswered = computed(
  () => detected.value.length > 0 && !ticked.value.length
);

function toggle(target: Target, event: Event) {
  const enabled = requestedState(event, target.enabled);

  if (!busy.value) {
    library.setTargetEnabled(target, enabled);
  }
}

function toggleAll(event: Event) {
  requestedState(event, allTicked.value);

  if (busy.value) {
    return;
  }

  const enabled = !allTicked.value;
  library.setTargetsEnabled(
    detected.value.filter((target) => target.enabled !== enabled),
    enabled
  );
}
</script>

<template>
  <section :aria-labelledby="questionId">
    <div v-if="detected.length" class="card setup-tools">
      <label v-if="many" class="tick-row">
        <input
          type="checkbox"
          :checked="allTicked"
          :indeterminate="ticked.length > 0 && !allTicked"
          :aria-disabled="busy || undefined"
          @change="toggleAll"
        />
        All {{ detected.length }} tools
      </label>
      <div :class="{ pairs: many }">
        <label v-for="target in detected" :key="target.id" class="tick-row">
          <input
            type="checkbox"
            :checked="target.enabled"
            :aria-disabled="busy || undefined"
            @change="toggle(target, $event)"
          />
          <TargetIcon :id="target.id" />
          <b>{{ target.name }}</b>
        </label>
      </div>
    </div>
    <ul v-if="paused.length" class="card">
      <li
        v-for="target in paused"
        :key="target.id"
        class="set-row"
        :aria-label="target.name"
      >
        <TargetIcon :id="target.id" />
        <b class="set-label">{{ target.name }}</b>
        <PausedTag />
        <PauseNote :pause="target.pause!" />
      </li>
    </ul>
    <p v-if="!detected.length && !paused.length" class="small muted">
      Loadout didn’t find any AI tools on this computer yet. Loadout works with
      {{ namesOf(targets) }} once installed.
    </p>
  </section>
  <div class="setup-actions">
    <button
      type="button"
      :class="unanswered ? 'secondary-button' : 'primary-button'"
      @click="emit('next')"
    >
      {{ unanswered ? "Skip" : "Next" }}
    </button>
  </div>
</template>
