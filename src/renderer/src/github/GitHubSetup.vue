<script setup lang="ts">
import {
  gitHubCliUrl,
  oldestGitHubCliVersion,
} from "../../../shared/github-cli";
import GitHubLink from "./GitHubLink.vue";
import LoginCommand from "./LoginCommand.vue";
import type { SetupGuidance } from "./setup-guidance";

defineProps<{ setup: SetupGuidance }>();
</script>

<!-- What the user does outside Loadout before it can connect. -->
<template>
  <div class="github-setup">
    <p v-if="setup.install" class="small">
      Loadout needs version {{ oldestGitHubCliVersion }} or later, from
      <GitHubLink :url="gitHubCliUrl">cli.github.com</GitHubLink>
    </p>
    <template v-if="setup.signIn">
      <p class="small">
        {{ setup.install ? "Then sign in" : "Sign in" }} from a terminal:
      </p>
      <LoginCommand />
    </template>
  </div>
</template>
