<script setup lang="ts">
import { computed, ref, useId } from "vue";
import type {
  LibrarySkill,
  SkillChoice,
  Target,
} from "../../../shared/loadout-bridge";
import { choiceCovers, sameRepository } from "../../../shared/skill-choice";
import { countLabel } from "../count-label";
import ConfirmationDialog from "../dialogs/ConfirmationDialog.vue";

const { target, skills } = defineProps<{
  target: Target;
  skills: LibrarySkill[];
}>();
const emit = defineEmits<{ choose: [choice: SkillChoice]; cancel: [] }>();

const saved = target.skillChoice;
const savedRepositories =
  saved?.kind === "repositories" ? saved.repositories : [];
// Undefined until the user answers. Loadout never guesses.
const kind = ref(saved?.kind);
const chosen = ref(savedRepositories);
const groupId = useId();

function isActiveHere(skill: LibrarySkill) {
  return skill.activeTargets.some(({ id }) => id === target.id);
}

const repositories = computed(() => {
  const groups = new Map<string, { name: string; skills: LibrarySkill[] }>();
  // A chosen repository may have no Skills in the Library for now.
  for (const name of savedRepositories)
    groups.set(name.toLowerCase(), { name, skills: [] });
  for (const skill of skills) {
    const name = skill.source.repository;
    const key = name.toLowerCase();
    const group = groups.get(key) ?? { name, skills: [] };
    group.skills.push(skill);
    groups.set(key, group);
  }
  return [...groups]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([, group]) => {
      const total = group.skills.length;
      const active = group.skills.filter(isActiveHere).length;
      return {
        name: group.name,
        checked: chosen.value.some((name) => sameRepository(name, group.name)),
        summary:
          active && active < total
            ? `${active} of ${total} active`
            : countLabel(total, "Skill"),
      };
    });
});

function toggle(name: string) {
  const others = chosen.value.filter((other) => !sameRepository(other, name));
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
        !isActiveHere(skill) &&
        choiceCovers(choice.value, skill.source.repository)
    ).length
);
const hint = computed(() => {
  if (choice.value) return "";
  return kind.value
    ? "Choose at least one repository."
    : "Choose one to continue.";
});
</script>

<template>
  <ConfirmationDialog
    class="choice-dialog"
    :title="`Which Skills should ${target.name} get?`"
    :confirm-label="
      turningOn ? `Turn on ${countLabel(turningOn, 'Skill')}` : 'Save'
    "
    confirm-style="primary"
    :confirm-disabled="!choice"
    @confirm="choice && emit('choose', choice)"
    @cancel="emit('cancel')"
  >
    <p>
      Loadout copies them from your Library. This never turns a Skill off, and
      you can change it later.
    </p>
    <template #choices>
      <div
        role="radiogroup"
        :aria-label="`Skills for ${target.name}`"
        class="dialog-choices"
      >
        <label>
          <input
            v-model="kind"
            type="radio"
            :name="groupId"
            value="every"
            :autofocus="!kind || kind === 'every'"
            :aria-labelledby="`${groupId}-every`"
            :aria-describedby="`${groupId}-every-description`"
          />
          <span :id="`${groupId}-every`">Every Skill</span>
          <span :id="`${groupId}-every-description`">
            Everything in your Library now, and new Skills as you add them.
          </span>
        </label>
        <label>
          <input
            v-model="kind"
            type="radio"
            :name="groupId"
            value="repositories"
            :autofocus="kind === 'repositories'"
            :aria-labelledby="`${groupId}-repositories`"
            :aria-describedby="`${groupId}-repositories-description`"
          />
          <span :id="`${groupId}-repositories`"
            >Everything from some repositories</span
          >
          <span :id="`${groupId}-repositories-description`">
            You choose which. New Skills from them are included too.
          </span>
        </label>
        <div
          v-if="kind === 'repositories'"
          role="group"
          aria-label="Repositories"
          class="dialog-checklist"
        >
          <label v-for="{ name, checked, summary } in repositories" :key="name">
            <input type="checkbox" :checked="checked" @change="toggle(name)" />
            <span>{{ name }}</span>{{ " " }}
            <small>{{ summary }}</small>
          </label>
        </div>
        <label>
          <input
            v-model="kind"
            type="radio"
            :name="groupId"
            value="picked"
            :autofocus="kind === 'picked'"
            :aria-labelledby="`${groupId}-picked`"
            :aria-describedby="`${groupId}-picked-description`"
          />
          <span :id="`${groupId}-picked`">Only the Skills I pick</span>
          <span :id="`${groupId}-picked-description`">
            You turn each one on in your Library.
          </span>
        </label>
      </div>
      <p class="dialog-hint">{{ hint }}</p>
    </template>
  </ConfirmationDialog>
</template>
