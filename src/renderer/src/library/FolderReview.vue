<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, useId } from "vue";
import { useModalDialog, wrapTab } from "../dialogs/modal-state";
import { useDialogAnnouncement } from "../announcements";
import OutlineIcon from "../icons/OutlineIcon.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import { type ExistingFolder, impact } from "./install-plan";
const { folders, approved } = defineProps<{
  folders: ExistingFolder[];
  approved: Set<string>;
}>();
const emit = defineEmits<{ cancel: []; apply: [draft: Set<string>] }>();
const dialog = useTemplateRef("dialog");
const title = useId();
const description = useId();
useModalDialog(dialog);
const draft = shallowRef(new Set(approved));
const totalId = useId();
const impactId = useId();
useDialogAnnouncement(dialog, () => impact(draft.value.size));

const groups = computed(() => {
  const targets = new Map(folders.map((f) => [f.target.id, f.target]));
  return Array.from(targets.values(), (target) => {
    const rows = folders.filter((f) => f.target.id === target.id);
    return {
      target,
      rows,
      count: rows.filter((row) => draft.value.has(row.key)).length,
    };
  });
});
function toggle(rows: ExistingFolder[], count: number) {
  const next = new Set(draft.value);
  for (const row of rows) {
    if (count) next.delete(row.key);
    else next.add(row.key);
  }
  draft.value = next;
}
</script>
<template>
  <dialog
    class="dialog folder-review"
    ref="dialog"
    aria-modal="true"
    :aria-labelledby="title"
    :aria-describedby="[description, impactId].join(' ')"
    @cancel.prevent="emit('cancel')"
    @keydown.tab="wrapTab"
  >
    <h2 :id="title" autofocus tabindex="-1" class="dialog-title">
      Choose folders to replace
    </h2>
    <p :id="description">
      Checked folders will be replaced with copies from your Library. Leave a
      folder unchecked to keep its files.
    </p>
    <label class="folder-heading">
      <input
        type="checkbox"
        :aria-label="`Replace all ${folders.length} folders`"
        :aria-describedby="totalId"
        :checked="draft.size > 0"
        :indeterminate="draft.size > 0 && draft.size < folders.length"
        @change="toggle(folders, draft.size)"
      />
      Replace all {{ folders.length }} folders
      <span :id="totalId">{{ draft.size }} selected</span>
    </label>
    <div class="folder-list">
      <div v-for="{ target, rows, count } in groups" :key="target.id">
        <label class="folder-heading">
          <input
            type="checkbox"
            :aria-label="`Replace all in ${target.name}`"
            :aria-describedby="totalId + target.id"
            :checked="count > 0"
            :indeterminate="count > 0 && count < rows.length"
            @change="toggle(rows, count)"
          />
          <TargetIcon :id="target.id" />{{ target.name }}
          <span :id="totalId + target.id"
            >{{ count }} of {{ rows.length }}</span
          >
        </label>
        <label v-for="folder in rows" :key="folder.key" class="folder-row">
          <input
            type="checkbox"
            :aria-label="`Replace ${folder.skillName} in ${target.name}`"
            v-model="draft"
            :value="folder.key"
          />
          {{ folder.skillName }}
        </label>
      </div>
    </div>
    <div class="folder-impact" :class="{ warning: draft.size }" :id="impactId">
      <OutlineIcon :name="draft.size ? 'warning' : 'info'" />{{
        impact(draft.size)
      }}
    </div>
    <div class="dialog-actions">
      <button type="button" class="secondary-button" @click="emit('cancel')">
        Cancel
      </button>
      <button
        type="button"
        class="primary-button"
        @click="emit('apply', draft)"
      >
        Done
      </button>
    </div>
  </dialog>
</template>
