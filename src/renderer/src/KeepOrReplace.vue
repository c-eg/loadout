<script lang="ts">
export type KeepOrReplaceAnswer = "keep" | "replace";
</script>

<script setup lang="ts">
import { useId } from "vue";

const { keepLabel = "Keep it", replaceLabel = "Replace it" } = defineProps<{
  label: string;
  keepLabel?: string;
  replaceLabel?: string;
}>();
// Undefined until the user decides, with neither answer suggested.
const answer = defineModel<KeepOrReplaceAnswer>();
const name = useId();
</script>

<template>
  <div class="segments" role="radiogroup" :aria-label="label">
    <label>
      <input v-model="answer" type="radio" :name="name" value="keep" />
      <span>{{ keepLabel }}</span>
    </label>
    <label class="destructive">
      <input v-model="answer" type="radio" :name="name" value="replace" />
      <span>{{ replaceLabel }}</span>
    </label>
  </div>
</template>
