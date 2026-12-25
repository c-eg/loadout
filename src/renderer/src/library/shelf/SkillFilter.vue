<script lang="ts">
export type SkillFilterChoice = "all" | "on" | "off";
</script>

<script setup lang="ts">
import { useId } from "vue";

defineProps<{
  options: { value: SkillFilterChoice; label: string; count: number }[];
}>();
const chosen = defineModel<SkillFilterChoice>({ required: true });
const name = useId();
</script>

<template>
  <div class="segments filter" role="radiogroup" aria-label="Show">
    <label v-for="{ value, label, count } in options" :key="value">
      <input
        v-model="chosen"
        type="radio"
        :name="name"
        :value="value"
        :disabled="!count && value !== chosen"
      />
      <span>{{ label }} {{ count }}</span>
    </label>
  </div>
</template>
