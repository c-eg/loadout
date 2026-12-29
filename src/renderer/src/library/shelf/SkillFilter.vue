<script lang="ts">
export type SkillFilterChoice = "all" | "on" | "off" | "modified" | "unmanaged";

export interface SkillFilterOption {
  value: SkillFilterChoice;
  label: string;
  count: number;
}
</script>

<script setup lang="ts">
import { computed, useId, useTemplateRef } from "vue";
import { useDismissibleMenu } from "../../dismissible-menu";
import OutlineIcon from "../../icons/OutlineIcon.vue";

const { options } = defineProps<{ options: SkillFilterOption[] }>();
const chosen = defineModel<SkillFilterChoice>({ required: true });

const menuId = useId();
const button = useTemplateRef("button");
const menu = useTemplateRef("menu");
const { open, closeAndRestoreFocus, dismissOnFocusElsewhere } =
  useDismissibleMenu(button, menu);

const describe = ({ label, count }: SkillFilterOption) => `${label} ${count}`;
const current = computed(() =>
  describe(options.find(({ value }) => value === chosen.value)!)
);

function choose(value: SkillFilterChoice) {
  chosen.value = value;
  closeAndRestoreFocus();
}
</script>

<template>
  <div class="filter" @keydown.esc="open && closeAndRestoreFocus()">
    <button
      ref="button"
      type="button"
      class="secondary-button filter-button"
      :data-choice="chosen"
      :aria-label="`Show: ${current}`"
      :aria-expanded="open"
      :aria-controls="menuId"
      @click="open = !open"
      @focusout="dismissOnFocusElsewhere"
    >
      <OutlineIcon name="filter" />
      {{ current }}
      <OutlineIcon name="chevron-right" class="filter-chevron" />
    </button>
    <ul
      v-show="open"
      :id="menuId"
      ref="menu"
      class="popover filter-menu"
      aria-label="Show"
      @mousedown.prevent
      @focusout="dismissOnFocusElsewhere"
    >
      <li
        v-for="option in options"
        :key="option.value"
        :class="{ 'filter-divider': option.value === 'modified' }"
      >
        <button
          type="button"
          class="menu-item filter-choice"
          :data-choice="option.value"
          :aria-current="option.value === chosen || undefined"
          :disabled="!option.count"
          @click="choose(option.value)"
        >
          <OutlineIcon name="check" />
          <!-- The space keeps them apart when read aloud. -->
          <span>{{ option.label }}</span>{{ " " }}
          <span class="side-count">{{ option.count }}</span>
        </button>
      </li>
    </ul>
  </div>
</template>
