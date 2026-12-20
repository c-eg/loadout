<script setup lang="ts">
import { computed, useId } from "vue";
import type {
  SkillPreview,
  SourcePreview,
} from "../../../shared/loadout-bridge";
import SkillChoiceDetails from "./SkillChoiceDetails.vue";
import { isNewToLibrary, isSkillSelected } from "./skill-source";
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
  selectedCount: number;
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

const checkedCount = computed(
  () =>
    checkboxSkills.value.filter((skill) =>
      isSkillSelected(skill, folderChoices.value)
    ).length
);
const allChecked = computed(
  () =>
    checkedCount.value > 0 && checkedCount.value === checkboxSkills.value.length
);
function selectAll() {
  if (props.disabled) return;
  const choices = new Map(folderChoices.value);
  for (const skill of checkboxSkills.value) {
    choices.set(skill.name, allChecked.value ? null : skill.source.path);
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

// Announce the risk on the choice itself, even when arrowing past a folder's details.
function describedBy(skill: SkillPreview, id: string, competing = false) {
  const ids = competing ? [id] : [];
  if (skill.scriptFiles.length) ids.push(id + "-scripts");
  return ids.join(" ") || undefined;
}
</script>

<template>
  <SourceFacts v-if="preview.path || !entries.length" :source="preview" />
  <div
    v-if="entries.length > 0"
    role="group"
    :aria-labelledby="checklistHeadingId"
    :aria-disabled="disabled || undefined"
  >
    <div class="skill-checklist-header">
      <label v-if="entries.length > 1">
        <input
          type="checkbox"
          aria-label="Select all Skills"
          :disabled="!checkboxSkills.length"
          :checked="allChecked"
          :indeterminate="checkedCount > 0 && !allChecked"
          :aria-disabled="disabled || undefined"
          @click="disabled && $event.preventDefault()"
          @change="selectAll"
        />
      </label>
      <h2 :id="checklistHeadingId">
        <template v-if="preview.path">
          Skills in the <code>{{ preview.path }}</code> folder of
          {{ preview.repository }}
        </template>
        <template v-else>Skills in {{ preview.repository }}</template>
      </h2>
      <span v-if="entries.length > 1"
        >{{ selectedCount }} of {{ entries.length }} selected</span
      >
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
              :checked="isSkillSelected(entry.skill, folderChoices)"
              :disabled="!isNewToLibrary(entry.skill)"
              :aria-disabled="disabled || undefined"
              :aria-describedby="describedBy(entry.skill, groupPrefix + index)"
              @click="disabled && $event.preventDefault()"
              @change="selectFolder(entry.skill, $event)"
            />
            <span class="skill-name">{{ entry.skill.name }}</span>
          </label>
          <SkillChoiceDetails
            :skill="entry.skill"
            :description-id="groupPrefix + index"
            show-folder
          />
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
                      describedBy(
                        skill,
                        `${groupPrefix}${index}-${folder}`,
                        entry.competing
                      )
                    "
                    :checked="isSkillSelected(skill, folderChoices)"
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
