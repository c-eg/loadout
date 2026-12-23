<script setup lang="ts">
import { computed, ref, useId, useTemplateRef } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import TargetIcon from "../icons/TargetIcon.vue";
import { useLibrary } from "../library/library-store";
import { namesOf } from "../library/skill-places";
import { focusScreenHeading } from "../screen-heading";

const emit = defineEmits<{ find: [repository: string]; skip: [] }>();

const library = useLibrary();
const { targets, busy } = library;
const heading = useTemplateRef("heading");
const toolsId = useId();
const repositoryId = useId();
const repository = ref("");
defineExpose({ focusHeading: () => focusScreenHeading(heading.value) });

const detected = computed(() =>
  targets.value.filter((target) => target.detected && !target.pause)
);
const others = computed(() =>
  targets.value.filter((target) => !target.detected)
);

function toggle(target: Target, event: Event) {
  const tick = event.target as HTMLInputElement;
  const enabled = tick.checked;
  tick.checked = target.enabled;
  if (!busy.value) library.setTargetEnabled(target, enabled);
}

function find() {
  if (repository.value.trim()) emit("find", repository.value);
}
</script>

<template>
  <div class="page setup-page">
    <header>
      <h1 ref="heading">Set up Loadout</h1>
      <p class="muted">Add a Skill once, then choose which AI tools use it.</p>
    </header>
    <p v-if="library.problemOn('library')" role="alert" class="error-message">
      {{ library.problemOn("library") }}
    </p>
    <section :aria-labelledby="toolsId">
      <h2 :id="toolsId">1. Tick the AI tools you want Loadout to manage</h2>
      <div v-if="detected.length" class="card setup-tools">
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
      <p class="small muted">
        {{
          detected.length
            ? "Found on this computer."
            : "Loadout didn’t find any AI tools on this computer yet."
        }}
        <template v-if="others.length">
          Loadout {{ detected.length ? "also " : "" }}works with
          {{ namesOf(others) }} once installed.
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
    <button type="button" class="quiet-button" @click="emit('skip')">
      Skip for now
    </button>
  </div>
</template>
