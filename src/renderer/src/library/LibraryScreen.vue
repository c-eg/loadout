<script setup lang="ts">
import { computed, onMounted, shallowRef } from "vue";
import { messageOf } from "../../../shared/error-message";
import type { LibrarySkill } from "../../../shared/loadout-bridge";
import { useLoadoutBridge } from "../loadout-bridge";
import AddSkillFlow from "./AddSkillFlow.vue";

type LibraryScreenState =
  | { view: "loading" }
  | { view: "loaded"; skills: LibrarySkill[]; notice: string }
  | { view: "adding"; skills: LibrarySkill[] }
  | { view: "failed"; message: string };

const bridge = useLoadoutBridge();
const state = shallowRef<LibraryScreenState>({ view: "loading" });
const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

const statusMessage = computed(() =>
  state.value.view === "loaded" ? state.value.notice : ""
);

async function loadLibrary(notice = "") {
  try {
    state.value = {
      view: "loaded",
      skills: await bridge.listLibrarySkills(),
      notice,
    };
  } catch (error) {
    state.value = {
      view: "failed",
      message: `loadout couldn't open your Library: ${messageOf(error)}`,
    };
  }
}

function describeAddedSkill(skill: LibrarySkill): string {
  const targetNames = skill.activeTargets.map((target) => target.name);
  return targetNames.length > 0
    ? `${skill.name} was installed in ${conjunction.format(targetNames)}.`
    : `${skill.name} was added to your Library.`;
}

function startAdding() {
  if (state.value.view !== "loaded") {
    return;
  }
  state.value = { view: "adding", skills: state.value.skills };
}

function cancelAdding() {
  if (state.value.view !== "adding") {
    return;
  }
  state.value = { view: "loaded", skills: state.value.skills, notice: "" };
}

async function onSkillAdded(skill: LibrarySkill) {
  await loadLibrary(describeAddedSkill(skill));
}

onMounted(() => void loadLibrary());
</script>

<template>
  <div class="library-screen">
    <AddSkillFlow
      v-if="state.view === 'adding'"
      @added="onSkillAdded"
      @cancel="cancelAdding"
    />
    <template v-else>
      <header class="screen-header">
        <div>
          <h1>Library</h1>
          <p class="screen-intro">
            Skills loadout manages for you, and the Targets each one is active
            in.
          </p>
        </div>
        <button
          v-if="state.view === 'loaded'"
          type="button"
          class="primary-button"
          @click="startAdding"
        >
          Add Skill
        </button>
      </header>
      <p v-if="state.view === 'loading'">Opening your Library…</p>
      <p v-else-if="state.view === 'failed'" role="alert" class="error-message">
        {{ state.message }}
      </p>
      <p v-else-if="state.skills.length === 0" class="library-empty">
        Your Library is empty. Add a Skill from GitHub to get started.
      </p>
      <ul v-else class="skill-list" aria-label="Skills">
        <li
          v-for="skill in state.skills"
          :key="skill.name"
          class="skill-row"
          :aria-label="skill.name"
        >
          <div class="skill-details">
            <span class="skill-name">{{ skill.name }}</span>
            <p class="skill-description">{{ skill.description }}</p>
            <span class="skill-source">
              From <span>{{ skill.source.repository }}</span>
            </span>
          </div>
          <ul
            v-if="skill.activeTargets.length > 0"
            class="target-badges"
            aria-label="Active Targets"
          >
            <li
              v-for="target in skill.activeTargets"
              :key="target.id"
              class="target-badge"
            >
              {{ target.name }}
            </li>
          </ul>
          <span v-else class="skill-parked">Not active in any Target</span>
        </li>
      </ul>
    </template>
    <p role="status" class="status-message">{{ statusMessage }}</p>
  </div>
</template>
