<script setup lang="ts">
import { computed, useId } from "vue";
import type { SourcePreview } from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import type { KeepOrReplaceAnswer } from "../KeepOrReplace.vue";
import type { AddSession } from "./add-session";
import { folderKey } from "./existing-folders";
import SkillPick from "./SkillPick.vue";

const { preview, session } = defineProps<{
  preview: SourcePreview;
  session: AddSession;
}>();

const { elsewhere } = session.source;
const { skills: choices, folders } = session;
const { chosen, fresh, others, conflicts, picked, allPicked } = choices;
const { relevant, replaceable } = folders;
const headingId = useId();

const title = computed(() => {
  // The user has typed another repository since, so say which one these are in.
  const inRepository = elsewhere.value ? ` in ${preview.repository}` : "";

  if (fresh.value.length) {
    return countLabel(fresh.value.length, "new Skill") + inRepository;
  }

  return (
    (preview.skills.length ? "No new Skills" : "No Skills found") + inRepository
  );
});

// A press that began before another folder turned up isn't about that one.
let pressedOn = "";

function shownFolders() {
  return JSON.stringify(replaceable.value.map(folderKey));
}

function answerAll(answer: KeepOrReplaceAnswer, { detail }: MouseEvent) {
  const byKeyboard = detail === 0;

  if (byKeyboard || pressedOn === shownFolders()) {
    folders.answerAll(answer);
  }
}
</script>

<template>
  <section class="card" :aria-labelledby="headingId">
    <div class="card-head">
      <label v-if="fresh.length > 1" class="tick-all">
        <input
          type="checkbox"
          aria-label="Select all new Skills"
          :checked="allPicked"
          :indeterminate="picked.length > 0 && !allPicked"
          @change="choices.pickAll"
        />
      </label>
      <h2 :id="headingId">{{ title }}</h2>
      <span v-if="fresh.length" class="small muted"
        >{{ picked.length }} selected</span
      >
    </div>
    <div v-if="replaceable.length > 2" class="notice compact all-folders">
      <p>{{ replaceable.length }} folders already exist.</p>
      <div class="notice-actions" @pointerdown="pressedOn = shownFolders()">
        <button
          type="button"
          class="secondary-button small-button"
          @click="answerAll('keep', $event)"
        >
          Keep all
        </button>
        <button
          type="button"
          class="secondary-button small-button"
          @click="answerAll('replace', $event)"
        >
          Replace all
        </button>
      </div>
    </div>
    <ul v-if="fresh.length" aria-label="New Skills">
      <SkillPick
        v-for="skill in fresh"
        :key="skill.name"
        :name="skill.name"
        :folders="skill.folders"
        :picked="chosen.has(skill.name)"
        :folder="chosen.get(skill.name)"
        :conflicts="
          relevant.filter(({ skillName }) => skillName === skill.name)
        "
        :answer-of="folders.answerOf"
        @pick="(on) => choices.setPicked(skill, on)"
        @use-folder="(path) => session.chooseFolder(skill.name, path)"
        @answer="folders.answer"
      />
    </ul>
    <div
      v-for="{ names, what, help } in others"
      :key="what"
      class="card-more small muted"
    >
      <h3>{{ names.length }} {{ what }}</h3>
      <p>{{ names.join(", ") }}</p>
      <p v-if="help">{{ help }}</p>
    </div>
    <div v-if="conflicts.length" class="card-more small muted">
      <h3>{{ countLabel(conflicts.length, "Skill") }} you can’t add</h3>
      <p v-for="explanation in conflicts" :key="explanation">
        {{ explanation }}
      </p>
    </div>
    <div v-if="preview.rejectedFolders.length" class="card-more small muted">
      <h3>
        {{ countLabel(preview.rejectedFolders.length, "folder") }} Loadout can’t
        use
      </h3>
      <p v-for="folder in preview.rejectedFolders" :key="folder.path">
        <code>{{ folder.path || "Repository root" }}</code>
        {{ folder.problem }}
      </p>
    </div>
  </section>
</template>
