<script setup lang="ts">
import { computed, useId } from "vue";
import type {
  SkillPreview,
  SourcePreview,
} from "../../../shared/loadout-bridge";
import SkillChoiceDetails from "./SkillChoiceDetails.vue";
import { isNewToLibrary } from "./skill-source";
import SourceFacts from "./SourceFacts.vue";

type SkillChoiceEntry =
  | { kind: "single"; skill: SkillPreview }
  | {
      kind: "group";
      name: string;
      skills: SkillPreview[];
      competing: boolean;
    };

const props = defineProps<{
  preview: SourcePreview;
  disabled: boolean;
}>();

const folderChoices = defineModel<Map<string, string | null>>({
  required: true,
});

const checklistHeadingId = useId();
const rejectedHeadingId = useId();
const groupPrefix = `${useId()}-group-`;

const entries = computed<SkillChoiceEntry[]>(() => {
  const byName = new Map<string, SkillPreview[]>();
  for (const skill of props.preview.skills) {
    const existing = byName.get(skill.name);
    if (existing) {
      existing.push(skill);
    } else {
      byName.set(skill.name, [skill]);
    }
  }
  return [...byName.entries()].map(([name, skills]) => {
    const [onlySkill, ...otherSkills] = skills;
    if (onlySkill && otherSkills.length === 0) {
      return { kind: "single", skill: onlySkill };
    }
    return {
      kind: "group",
      name,
      skills,
      competing: skills.filter(isNewToLibrary).length > 1,
    };
  });
});

const checkboxSkills = computed(() =>
  entries.value
    .flatMap((entry) => {
      if (entry.kind === "single") return [entry.skill];
      return entry.competing ? [] : entry.skills;
    })
    .filter(isNewToLibrary)
);
const allChecked = computed(() =>
  checkboxSkills.value.every(
    (skill) => folderChoices.value.get(skill.name) === skill.source.path
  )
);

function selectAll() {
  if (props.disabled || allChecked.value) return;
  const choices = new Map(folderChoices.value);
  for (const skill of checkboxSkills.value) {
    choices.set(skill.name, skill.source.path);
  }
  folderChoices.value = choices;
}

function choose(name: string, path: string | null) {
  if (props.disabled) return;
  folderChoices.value = new Map(folderChoices.value).set(name, path);
}

function selectFolder(skill: SkillPreview, event: Event) {
  const input = event.target as HTMLInputElement;
  choose(skill.name, input.checked ? skill.source.path : null);
}
</script>

<template>
  <SourceFacts :source="preview" />
  <div
    v-if="entries.length > 0"
    role="group"
    :aria-labelledby="checklistHeadingId"
    :aria-disabled="disabled || undefined"
  >
    <div class="skill-checklist-header">
      <h2 :id="checklistHeadingId">
        <template v-if="preview.path">
          Skills in the <code>{{ preview.path }}</code> folder of
          {{ preview.repository }}
        </template>
        <template v-else>Skills in {{ preview.repository }}</template>
      </h2>
      <button
        v-if="checkboxSkills.length > 1"
        type="button"
        class="secondary-button"
        :aria-disabled="disabled || allChecked || undefined"
        @click="selectAll"
      >
        Select all
      </button>
    </div>
    <ul class="skill-choices">
      <template
        v-for="(entry, index) in entries"
        :key="
          entry.kind === 'single'
            ? `single:${entry.skill.source.path}`
            : `group:${entry.name}`
        "
      >
        <li
          v-if="entry.kind === 'single'"
          class="skill-choice"
          :aria-label="entry.skill.name"
        >
          <label class="skill-choice-label">
            <input
              type="checkbox"
              :checked="
                folderChoices.get(entry.skill.name) === entry.skill.source.path
              "
              :disabled="!isNewToLibrary(entry.skill)"
              :aria-disabled="disabled || undefined"
              @click="disabled && $event.preventDefault()"
              @change="selectFolder(entry.skill, $event)"
            />
            <span class="skill-name">{{ entry.skill.name }}</span>
          </label>
          <SkillChoiceDetails :skill="entry.skill" show-folder />
        </li>
        <li v-else class="skill-choice skill-group" :aria-label="entry.name">
          <div class="skill-group-header">
            <span class="skill-name">{{ entry.name }}</span>
            <span
              v-if="entry.competing"
              :id="groupPrefix + index"
              class="skill-group-note"
            >
              Choose one folder or skip this Skill
            </span>
          </div>
          <div
            :role="entry.competing ? 'radiogroup' : undefined"
            :aria-label="entry.competing ? entry.name : undefined"
            :aria-describedby="
              entry.competing ? groupPrefix + index : undefined
            "
          >
            <ul class="skill-variants" :aria-label="`${entry.name} folders`">
              <li
                v-for="(skill, folder) in entry.skills"
                :key="skill.source.path"
                class="skill-variant"
                :aria-label="skill.source.path"
              >
                <label class="skill-choice-label">
                  <input
                    :type="entry.competing ? 'radio' : 'checkbox'"
                    :name="groupPrefix + index"
                    :aria-label="`${skill.source.path} (${entry.name})`"
                    :aria-describedby="
                      entry.competing
                        ? `${groupPrefix}${index}-${folder}`
                        : undefined
                    "
                    :checked="
                      folderChoices.get(entry.name) === skill.source.path
                    "
                    :disabled="!isNewToLibrary(skill)"
                    :aria-disabled="disabled || undefined"
                    @click="disabled && $event.preventDefault()"
                    @change="selectFolder(skill, $event)"
                  />
                  <code class="skill-folder">{{ skill.source.path }}</code>
                </label>
                <SkillChoiceDetails
                  :skill="skill"
                  :description-id="`${groupPrefix}${index}-${folder}`"
                />
              </li>
              <li v-if="entry.competing" class="skill-variant">
                <label class="skill-choice-label">
                  <input
                    type="radio"
                    :name="groupPrefix + index"
                    :checked="folderChoices.get(entry.name) === null"
                    :aria-disabled="disabled || undefined"
                    @click="disabled && $event.preventDefault()"
                    @change="choose(entry.name, null)"
                  />
                  Skip {{ entry.name }}
                </label>
              </li>
            </ul>
          </div>
        </li>
      </template>
    </ul>
  </div>
  <section
    v-if="preview.rejectedFolders.length > 0"
    class="rejected-folders"
    :aria-labelledby="rejectedHeadingId"
  >
    <h2 :id="rejectedHeadingId" class="file-list-title">
      Folders Loadout can't install
    </h2>
    <ul class="file-list">
      <li v-for="folder in preview.rejectedFolders" :key="folder.path">
        <code>{{ folder.path || "Repository root" }}</code>:
        {{ folder.problem }}
      </li>
    </ul>
  </section>
</template>
