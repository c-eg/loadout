<script setup lang="ts">
import {
  gitHubCliUrl,
  gitHubLoginCommand,
  oldestGitHubCliVersion,
} from "../../../shared/github-cli";
import type { GitHubCliSetup } from "../../../shared/loadout-bridge";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useLoadoutBridge } from "../loadout-bridge";
import { useToasts } from "../toasts";
import GitHubLink from "./GitHubLink.vue";
import { setupTitle } from "./setup-guidance";

defineProps<{ setup: GitHubCliSetup }>();

const bridge = useLoadoutBridge();
const { notify } = useToasts();

async function copy() {
  const copied = await bridge.copyGitHubLoginCommand().then(
    () => true,
    () => false
  );
  notify({
    id: "github-command",
    kind: copied ? "success" : "error",
    message: copied
      ? "Command copied."
      : "Loadout couldn't copy the command. Select it to copy it yourself.",
  });
}
</script>

<!-- What the user does outside Loadout before it can connect. -->
<template>
  <div class="set-label github-setup">
    <b>{{ setupTitle(setup) }}</b>
    <p v-if="setup.kind !== 'signed-out'" class="small">
      Loadout needs version {{ oldestGitHubCliVersion }} or later, from
      <GitHubLink :url="gitHubCliUrl">cli.github.com</GitHubLink>
    </p>
    <template v-if="setup.kind !== 'outdated'">
      <p class="small">
        {{ setup.kind === "missing" ? "Then sign in" : "Sign in" }} from a
        terminal:
      </p>
      <div class="command">
        <code>{{ gitHubLoginCommand }}</code>
        <button
          type="button"
          class="secondary-button small-button"
          aria-label="Copy command"
          @click="copy"
        >
          <OutlineIcon name="copy" />
          Copy
        </button>
      </div>
    </template>
  </div>
</template>
