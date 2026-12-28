<script setup lang="ts">
import { computed, ref, useId } from "vue";
import type {
  PlacementConflict,
  SkillPreview,
} from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import OutlineIcon from "../icons/OutlineIcon.vue";
import KeepOrReplace, { type KeepOrReplaceAnswer } from "../KeepOrReplace.vue";
import { fileTree } from "./file-tree";
import FileTree from "./FileTree.vue";

const { name, folders, picked, folder, conflicts, answerOf } = defineProps<{
  name: string;
  // Every folder in the repository that holds a Skill with this name.
  folders: SkillPreview[];
  picked: boolean;
  folder?: string;
  conflicts: PlacementConflict[];
  answerOf: (conflict: PlacementConflict) => KeepOrReplaceAnswer | undefined;
}>();
const emit = defineEmits<{
  pick: [picked: boolean];
  useFolder: [path: string];
  answer: [conflict: PlacementConflict, answer: KeepOrReplaceAnswer];
}>();

const id = useId();
const filesShown = ref(false);
const preview = computed(
  () =>
    folders.find((candidate) => candidate.source.path === folder) ?? folders[0]!
);
const scripts = computed(() => preview.value.scriptFiles.length);
const files = computed(() => fileTree(preview.value));
// Always taller than its limit, so it always scrolls.
const isLongList = computed(() => preview.value.files.length > 18);
function folderName(path: string) {
  return path || "Repository root";
}
</script>

<template>
  <li class="pick" :aria-label="name">
    <input
      :id="id"
      type="checkbox"
      :checked="picked"
      :aria-describedby="`${id}-about${scripts ? ` ${id}-scripts` : ''}`"
      @change="emit('pick', ($event.target as HTMLInputElement).checked)"
    />
    <div class="pick-body">
      <div class="pick-head">
        <label :for="id">
          <b>{{ name }}</b>
        </label>
        <button
          type="button"
          class="secondary-button small-button"
          :aria-expanded="filesShown"
          :aria-controls="`${id}-files`"
          :aria-label="`${countLabel(preview.files.length, 'file')} in ${name}`"
          @click="filesShown = !filesShown"
        >
          <OutlineIcon name="chevron-right" class="disclosure-icon" />
          {{ countLabel(preview.files.length, "file") }}
        </button>
      </div>
      <p :id="`${id}-about`" class="small muted">{{ preview.description }}</p>
      <p v-if="scripts" :id="`${id}-scripts`" class="script-warning">
        <OutlineIcon name="warning" />
        AI tools may run its {{ countLabel(scripts, "script") }}. Only add
        Skills you trust.
      </p>
      <div v-show="filesShown" :id="`${id}-files`" class="pick-files small">
        <div class="file-row muted">
          <OutlineIcon name="folder" />
          <p>
            <code>{{ folderName(preview.source.path) }}</code> on
            <code>{{ preview.source.branch }}</code>
          </p>
        </div>
        <FileTree
          :entries="files"
          :class="{ 'long-list': isLongList }"
          :tabindex="isLongList ? 0 : undefined"
          aria-label="Files"
        />
      </div>
      <div
        v-if="picked && folders.length > 1"
        class="pick-folders"
        role="radiogroup"
        :aria-label="`Folder for ${name}`"
      >
        <p>{{ folders.length }} folders use this name. Choose one.</p>
        <label v-for="{ source } in folders" :key="source.path">
          <input
            type="radio"
            :name="`${id}-folder`"
            :checked="folder === source.path"
            @change="emit('useFolder', source.path)"
          />
          <code>{{ folderName(source.path) }}</code>
        </label>
      </div>
      <div
        v-for="conflict in conflicts"
        :key="conflict.target.id"
        class="notice compact"
      >
        <template v-if="conflict.kind === 'unmanaged-skill'">
          <p>{{ conflict.target.name }} already has its own {{ name }}.</p>
          <KeepOrReplace
            :model-value="answerOf(conflict)"
            :label="`${conflict.target.name}’s own ${name}`"
            @update:model-value="
              (answer) => answer && emit('answer', conflict, answer)
            "
          />
        </template>
        <p v-else>{{ conflict.explanation }} Loadout will skip it there.</p>
      </div>
    </div>
  </li>
</template>
