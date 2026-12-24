<script lang="ts">
export type KeepOrReplaceAnswer = "keep" | "replace";
</script>

<script setup lang="ts">
import { useId } from "vue";

const { label } = defineProps<{ label: string }>();
// Undefined until the user decides, with neither answer suggested.
const answer = defineModel<KeepOrReplaceAnswer>();
const name = useId();
</script>

<template>
  <div class="segments" role="radiogroup" :aria-label="label">
    <label>
      <input v-model="answer" type="radio" :name="name" value="keep" />
      <span>Keep it</span>
    </label>
    <label class="destructive">
      <input v-model="answer" type="radio" :name="name" value="replace" />
      <span>Replace it</span>
    </label>
  </div>
</template>
