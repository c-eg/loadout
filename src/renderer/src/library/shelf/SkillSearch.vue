<script setup lang="ts">
import { useTemplateRef } from "vue";
import OutlineIcon from "../../icons/OutlineIcon.vue";

const query = defineModel<string>({ required: true });
const field = useTemplateRef("field");

function focus() {
  field.value?.focus();
}

function clear() {
  query.value = "";
  focus();
}

defineExpose({ focus });
</script>

<template>
  <div class="search-field">
    <OutlineIcon name="search" />
    <input
      ref="field"
      v-model="query"
      type="search"
      aria-label="Search your Skills"
      placeholder="Search"
    />
    <button
      v-if="query"
      type="button"
      class="icon-button"
      aria-label="Clear search"
      @click="clear"
    >
      <OutlineIcon name="close" />
    </button>
  </div>
</template>
