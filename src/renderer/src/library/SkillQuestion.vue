<script setup lang="ts">
import { computed, ref, useId } from "vue";
import type {
  LibrarySkill,
  SkillChoice,
  Target,
} from "../../../shared/loadout-bridge";
import { choiceCovers } from "../../../shared/skill-choice";
import { countLabel } from "../count-label";
import RepositoryTicks from "./RepositoryTicks.vue";
import { isOn } from "./skill-places";

const { target, skills, busy } = defineProps<{
  target: Target;
  skills: LibrarySkill[];
  busy: boolean;
}>();
const emit = defineEmits<{ choose: [choice: SkillChoice] }>();

// Undefined until the user answers. Loadout never guesses.
const kind = ref<SkillChoice["kind"]>();
const chosen = ref<string[]>([]);
const headingId = useId();
const groupName = useId();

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
        !isOn(skill, target) &&
        choiceCovers(choice.value, skill.source.repository)
    ).length
);
const action = computed(() => {
  if (turningOn.value) return `Turn on ${countLabel(turningOn.value, "Skill")}`;
  return "Continue";
});
const help = computed(() => {
  if (!kind.value) return "Choose one to continue.";
  if (!choice.value) return "Tick at least one repository.";
  return "You can change what happens to new Skills in Settings.";
});

function submit() {
  if (choice.value && !busy) emit("choose", choice.value);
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
      <RepositoryTicks
        v-if="kind === 'repositories'"
        v-model="chosen"
        :skills="skills"
        label="Repositories"
      />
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
      <span class="small muted">{{ help }}</span>
    </div>
  </form>
</template>
