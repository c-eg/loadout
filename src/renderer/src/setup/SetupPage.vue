<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import { handOffLostFocus } from "../focus-handoff";
import TargetIcon from "../icons/TargetIcon.vue";
import { useLibrary } from "../library/library-store";
import { namesOf } from "../library/skill-places";
import { requestedState } from "../requested-state";
import { focusScreenHeading } from "../screen-heading";
import PausedTag from "../settings/PausedTag.vue";
import PauseNote from "../settings/PauseNote.vue";

const emit = defineEmits<{ find: [repository: string]; skip: [] }>();

const library = useLibrary();
const { state, targets, busy } = library;
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const toolsId = useId();
const repositoryId = useId();
const repository = ref("");
function focusHeading() {
  focusScreenHeading(heading.value);
}
defineExpose({ focusHeading });
// An AI tool can be uninstalled while the user is on its tick.
watch(targets, () => handOffLostFocus(root.value, focusHeading));

const detected = computed(() =>
  targets.value.filter((target) => target.detected && !target.pause)
);
const paused = computed(() => targets.value.filter(({ pause }) => pause));
const others = computed(() =>
  targets.value.filter((target) => !target.detected && !target.pause)
);
const many = computed(() => detected.value.length > 5);
const ticked = computed(() => detected.value.filter(({ enabled }) => enabled));
const allTicked = computed(() => ticked.value.length === detected.value.length);

function toggle(target: Target, event: Event) {
  const enabled = requestedState(event, target.enabled);
  if (!busy.value) library.setTargetEnabled(target, enabled);
}
function toggleAll(event: Event) {
  requestedState(event, allTicked.value);
  if (busy.value) return;
  const enabled = !allTicked.value;
  library.setTargetsEnabled(
    detected.value.filter((target) => target.enabled !== enabled),
    enabled
  );
}

function find() {
  if (repository.value.trim()) emit("find", repository.value);
}
</script>

<template>
  <div ref="root" class="page setup-page">
    <header>
      <h1 ref="heading">Set up Loadout</h1>
      <p class="muted">Add a Skill once, then choose which AI tools use it.</p>
    </header>
    <p
      v-if="state.view === 'loaded' && library.problemOn('library')"
      role="alert"
      class="error-message"
    >
      {{ library.problemOn("library") }}
    </p>
    <section :aria-labelledby="toolsId">
      <h2 :id="toolsId">1. Tick the AI tools you want Loadout to manage</h2>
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
      <p class="small muted">
        {{
          detected.length || paused.length
            ? "Found on this computer."
            : "Loadout didn’t find any AI tools on this computer yet."
        }}
        <template v-if="others.length">
          Loadout {{ detected.length || paused.length ? "also " : "" }}works
          with {{ namesOf(others) }} once installed.
        </template>
      </p>
    </section>
    <form @submit.prevent="find">
      <h2>
        <label :for="repositoryId">2. Find your first Skills</label>
      </h2>
      <div class="repository-field">
        <input
          :id="repositoryId"
          v-model="repository"
          class="text-input"
          type="text"
          placeholder="owner/repo or a GitHub link"
          autocomplete="off"
          spellcheck="false"
        />
        <button
          type="submit"
          class="primary-button"
          :disabled="!repository.trim()"
        >
          Find Skills
        </button>
      </div>
      <p class="small muted">
        You choose what to add, and where, on the next screen. Nothing is copied
        yet.
      </p>
    </form>
    <button type="button" class="secondary-button" @click="emit('skip')">
      Skip for now
    </button>
  </div>
</template>
