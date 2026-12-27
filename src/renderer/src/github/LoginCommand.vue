<script setup lang="ts">
import { gitHubLoginCommand } from "../../../shared/github-cli";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useGitHubConnection } from "./github-connection";

const { copyLoginCommand } = useGitHubConnection();
</script>

<!-- What signs in to GitHub CLI, to run in a terminal. -->
<template>
  <div class="command">
    <code>{{ gitHubLoginCommand }}</code>
    <button
      type="button"
      class="secondary-button small-button"
      aria-label="Copy command"
      @click="copyLoginCommand"
    >
      <OutlineIcon name="copy" />
      Copy
    </button>
  </div>
</template>
