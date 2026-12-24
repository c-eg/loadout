<script setup lang="ts">
import { computed, ref, useId } from "vue";
import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import { useLibrary } from "./library-store";
import { repositoryKey, repositorySections } from "./skill-sections";

const { target, skills, busy } = defineProps<{
  target: Target;
  // None of them is on yet.
  skills: LibrarySkill[];
  busy: boolean;
}>();
const emit = defineEmits<{
  // Those the AI tool has its own version of need an answer each, afterwards.
  turnOn: [skillNames: string[], asking: string[]];
  pick: [];
}>();

const library = useLibrary();
// Undefined until the user answers. Loadout never guesses.
const kind = ref<"every" | "repositories" | "picked">();
const chosen = ref<string[]>([]);
const headingId = useId();
const groupName = useId();

const repositories = computed(() => repositorySections(skills));
const turningOn = computed(() => {
  if (kind.value === "every") return skills;
  if (kind.value !== "repositories") return [];
  return skills.filter((skill) => chosen.value.includes(repositoryKey(skill)));
});
const answered = computed(
  () => kind.value === "picked" || turningOn.value.length > 0
);
const names = computed(() => turningOn.value.map(({ name }) => name));
const ready = computed(() =>
  names.value.filter((name) => !library.hasOwnVersion(name, target))
);
const help = computed(() => {
  if (answered.value) return "";
  return kind.value
    ? "Tick at least one repository."
    : "Choose one to continue.";
});

function submit() {
  if (!answered.value || busy) return;
  if (kind.value === "picked") emit("pick");
  else
    emit(
      "turnOn",
      ready.value,
      names.value.filter((name) => !ready.value.includes(name))
    );
}
</script>

<template>
  <form class="question" @submit.prevent="submit">
    <h2 :id="headingId">Which Skills should {{ target.name }} get?</h2>
    <div class="card" role="radiogroup" :aria-labelledby="headingId">
      <label class="answer">
        <input v-model="kind" type="radio" :name="groupName" value="every" />
        <span>
          <b>Every Skill</b>
          <span class="muted">All {{ skills.length }} in your Library.</span>
        </span>
      </label>
      <label class="answer">
        <input
          v-model="kind"
          type="radio"
          :name="groupName"
          value="repositories"
        />
        <span>
          <b>Everything from some repositories</b>
          <span class="muted">You choose which.</span>
        </span>
      </label>
      <div
        v-if="kind === 'repositories'"
        class="answer-list"
        role="group"
        aria-label="Repositories"
      >
        <label
          v-for="section in repositories"
          :key="section.key"
          class="tick-row"
        >
          <input v-model="chosen" type="checkbox" :value="section.key" />
          <b>{{ section.label }}</b>
          <span class="small muted">{{
            countLabel(section.skills.length, "Skill")
          }}</span>
        </label>
      </div>
      <label class="answer">
        <input v-model="kind" type="radio" :name="groupName" value="picked" />
        <span>
          <b>Only the Skills I pick</b>
          <span class="muted">Everything stays off until you turn it on.</span>
        </span>
      </label>
    </div>
    <div class="question-foot">
      <button
        type="submit"
        class="primary-button"
        :disabled="!answered"
        :aria-disabled="busy || undefined"
      >
        {{
          ready.length
            ? `Turn on ${countLabel(ready.length, "Skill")}`
            : "Continue"
        }}
      </button>
      <span v-if="help" class="small muted">{{ help }}</span>
    </div>
  </form>
</template>
