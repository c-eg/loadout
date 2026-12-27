<script setup lang="ts">
import {
  gitHubCliUrl,
  gitHubLoginCommand,
  oldestGitHubCliVersion,
} from "../../../shared/github-cli";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useGitHubConnection } from "./github-connection";
import GitHubLink from "./GitHubLink.vue";
import type { SetupGuidance } from "./setup-guidance";

defineProps<{ setup: SetupGuidance }>();
const { copyLoginCommand } = useGitHubConnection();
</script>

<!-- What the user does outside Loadout before it can connect. -->
<template>
  <div class="set-label github-setup">
    <b>{{ setup.title }}</b>
    <p v-if="setup.install" class="small">
      Loadout needs version {{ oldestGitHubCliVersion }} or later, from
      <GitHubLink :url="gitHubCliUrl">cli.github.com</GitHubLink>
    </p>
    <template v-if="setup.signIn">
      <p class="small">
        {{ setup.install ? "Then sign in" : "Sign in" }} from a terminal:
      </p>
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
  </div>
</template>
