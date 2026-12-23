<script setup lang="ts">
import { computed, onMounted, ref, useId, useTemplateRef } from "vue";
import type {
  LibrarySkill,
  SkillChoice,
  Target,
} from "../../../shared/loadout-bridge";
import { choiceCovers } from "../../../shared/skill-choice";
import { isSameRepository } from "../../../shared/source-location";
import { countLabel } from "../count-label";
import { focusScreenHeading } from "../screen-heading";
import { copyIn } from "./skill-places";
import { repositorySections } from "./skill-sections";

const { target, skills, busy, changing } = defineProps<{
  target: Target;
  skills: LibrarySkill[];
  busy: boolean;
  // The user came back to a question they had already answered.
  changing: boolean;
}>();
const emit = defineEmits<{ choose: [choice: SkillChoice]; cancel: [] }>();

const saved = target.skillChoice;
const savedRepositories =
  saved?.kind === "repositories" ? saved.repositories : [];
// Undefined until the user answers. Loadout never guesses.
const kind = ref(saved?.kind);
const chosen = ref(savedRepositories);
const headingId = useId();
const groupName = useId();
const heading = useTemplateRef("heading");
onMounted(() => {
  if (changing) focusScreenHeading(heading.value);
});

const repositories = computed(() => {
  const listed = repositorySections(skills).map((section) => ({
    name: section.label,
    total: section.skills.length,
  }));
  // A chosen repository may have no Skills in the Library for now.
  const absent = savedRepositories
    .filter((name) => !listed.some((it) => isSameRepository(it.name, name)))
    .map((name) => ({ name, total: 0 }));
  return [...listed, ...absent].map(({ name, total }) => ({
    name,
    count: countLabel(total, "Skill"),
    checked: chosen.value.some((other) => isSameRepository(other, name)),
  }));
});

function toggle(name: string) {
  const others = chosen.value.filter((other) => !isSameRepository(other, name));
  chosen.value =
    others.length < chosen.value.length ? others : [...others, name];
}

const choice = computed((): SkillChoice | undefined => {
  if (kind.value !== "repositories") return kind.value && { kind: kind.value };
  return chosen.value.length
    ? { kind: "repositories", repositories: [...chosen.value] }
    : undefined;
});
const turningOn = computed(
  () =>
    skills.filter(
      (skill) =>
        !copyIn(skill, target) &&
        choiceCovers(choice.value, skill.source.repository)
    ).length
);
const action = computed(() => {
  if (turningOn.value) return `Turn on ${countLabel(turningOn.value, "Skill")}`;
  return changing ? "Save" : "Continue";
});
const help = computed(() => {
  if (!kind.value) return "Choose one to continue.";
  if (!choice.value) return "Tick at least one repository.";
  return changing
    ? "This never turns a Skill off."
    : "You can change this later.";
});

function submit() {
  if (choice.value && !busy) emit("choose", choice.value);
}
</script>

<template>
  <form class="question" @submit.prevent="submit">
    <h2 :id="headingId" ref="heading">
      Which Skills should {{ target.name }} get?
    </h2>
    <div class="card" role="radiogroup" :aria-labelledby="headingId">
      <label class="answer">
        <input v-model="kind" type="radio" :name="groupName" value="every" />
        <span>
          <b>Every Skill</b>
          <span class="muted">
            All {{ skills.length }} now. New Skills turn on here too.
          </span>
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
          <span class="muted">
            You choose which. New Skills from them turn on here too.
          </span>
        </span>
      </label>
      <div
        v-if="kind === 'repositories'"
        class="answer-list"
        role="group"
        aria-label="Repositories"
      >
        <label
          v-for="{ name, count, checked } in repositories"
          :key="name"
          class="tick-row"
        >
          <input type="checkbox" :checked="checked" @change="toggle(name)" />
          <b>{{ name }}</b>
          <span class="small muted">{{ count }}</span>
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
        :disabled="!choice"
        :aria-disabled="busy || undefined"
      >
        {{ action }}
      </button>
      <button
        v-if="changing"
        type="button"
        class="secondary-button"
        @click="emit('cancel')"
      >
        Cancel
      </button>
      <span class="small muted">{{ help }}</span>
    </div>
  </form>
</template>
