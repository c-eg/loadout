<script setup lang="ts">
import claudeCode from "@lobehub/icons-static-svg/icons/claudecode-color.svg";
import cursor from "@lobehub/icons-static-svg/icons/cursor.svg";
import codex from "@lobehub/icons-static-svg/icons/codex-color.svg";
import copilot from "@lobehub/icons-static-svg/icons/githubcopilot.svg";
import geminiCli from "@lobehub/icons-static-svg/icons/geminicli-color.svg";
import antigravity from "@lobehub/icons-static-svg/icons/antigravity-color.svg";
import devin from "@lobehub/icons-static-svg/icons/devin-color.svg";
import opencode from "@lobehub/icons-static-svg/icons/opencode.svg";
import type { BuiltInTargetId } from "../../../shared/loadout-bridge";
import OutlineIcon from "./OutlineIcon.vue";
defineProps<{ id: BuiltInTargetId }>();
const icons = {
  "claude-code": claudeCode,
  cursor,
  codex,
  "github-copilot": copilot,
  "gemini-cli": geminiCli,
  antigravity,
  devin,
  opencode,
} satisfies Record<BuiltInTargetId, string>;
</script>
<template>
  <img
    v-if="icons[id]"
    class="tool-icon"
    :class="{
      monochrome: [cursor, copilot, opencode].includes(icons[id]),
    }"
    :src="icons[id]"
    alt=""
  />
  <!-- Custom Targets have no tool logo. -->
  <OutlineIcon v-else name="folder" />
</template>
