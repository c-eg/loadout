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
      installableCount: number;
    };

const props = defineProps<{
  preview: SourcePreview;
  disabled: boolean;
}>();

const pickedSkillPaths = defineModel<string[]>({ required: true });

const rejectedHeadingId = useId();
const notePrefix = `${useId()}-note-`;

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
      installableCount: skills.filter(isNewToLibrary).length,
    };
  });
});

function isPicked(skill: SkillPreview): boolean {
  return pickedSkillPaths.value.includes(skill.source.path);
}

function toggleSkill(skill: SkillPreview, event: Event) {
  if (props.disabled || !isNewToLibrary(skill)) {
    (event.target as HTMLInputElement).checked = isPicked(skill);
    return;
  }
  const { path } = skill.source;
  if (pickedSkillPaths.value.includes(path)) {
    pickedSkillPaths.value = pickedSkillPaths.value.filter(
      (pickedPath) => pickedPath !== path
    );
    return;
  }
  const sameNamePaths = new Set(
    props.preview.skills
      .filter((candidate) => candidate.name === skill.name)
      .map((candidate) => candidate.source.path)
  );
  pickedSkillPaths.value = [
    ...pickedSkillPaths.value.filter(
      (pickedPath) => !sameNamePaths.has(pickedPath)
    ),
    path,
  ];
}
</script>

<template>
  <SourceFacts :source="preview" />
  <fieldset
    v-if="entries.length > 0"
    class="skill-checklist"
    :aria-disabled="disabled || undefined"
  >
    <legend v-if="preview.path">
      Skills in the <code>{{ preview.path }}</code> folder of
      {{ preview.repository }}
    </legend>
    <legend v-else>Skills in {{ preview.repository }}</legend>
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
              :checked="isPicked(entry.skill)"
              :disabled="!isNewToLibrary(entry.skill)"
              :aria-disabled="disabled || undefined"
              @change="toggleSkill(entry.skill, $event)"
            />
            <span class="skill-name">{{ entry.skill.name }}</span>
          </label>
          <SkillChoiceDetails :skill="entry.skill" show-folder />
        </li>
        <li v-else class="skill-choice skill-group" :aria-label="entry.name">
          <div class="skill-group-header">
            <span class="skill-name">{{ entry.name }}</span>
            <span
              v-if="entry.installableCount > 1"
              :id="notePrefix + index"
              class="skill-group-note"
            >
              Found in {{ entry.skills.length }} folders — choose at most one
            </span>
          </div>
          <ul class="skill-variants" :aria-label="`${entry.name} folders`">
            <li
              v-for="skill in entry.skills"
              :key="skill.source.path"
              class="skill-variant"
              :aria-label="skill.source.path"
            >
              <label class="skill-choice-label">
                <input
                  type="checkbox"
                  :aria-label="`${skill.source.path} (${entry.name})`"
                  :aria-describedby="
                    entry.installableCount > 1 ? notePrefix + index : undefined
                  "
                  :checked="isPicked(skill)"
                  :disabled="!isNewToLibrary(skill)"
                  :aria-disabled="disabled || undefined"
                  @change="toggleSkill(skill, $event)"
                />
                <code class="skill-folder">{{ skill.source.path }}</code>
              </label>
              <SkillChoiceDetails :skill="skill" />
            </li>
          </ul>
        </li>
      </template>
    </ul>
  </fieldset>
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
