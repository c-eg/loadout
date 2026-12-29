<script setup lang="ts">
import { computed, useTemplateRef, watch } from "vue";
import { version } from "../../../../package.json";
import { handOffLostFocus } from "../focus-handoff";
import GitHubPanel from "../github/GitHubPanel.vue";
import { useLibrary } from "../library/library-store";
import LibraryFailure from "../library/LibraryFailure.vue";
import { useLoadoutBridge } from "../loadout-bridge";
import { focusScreenHeading } from "../screen-heading";
import AiToolsPanel from "./AiToolsPanel.vue";
import AppearancePanel from "./AppearancePanel.vue";
import UpdateSettingsPanel from "./UpdateSettingsPanel.vue";
import WindowsPanel from "./WindowsPanel.vue";

defineProps<{ visible: boolean }>();

const { platform } = useLoadoutBridge();
const library = useLibrary();
const { state, targets, enabledTargets } = library;
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const tools = useTemplateRef("tools");
const toolsHeading = useTemplateRef("toolsHeading");
const gitHubHeading = useTemplateRef("gitHubHeading");

function focusTools() {
  focusScreenHeading(toolsHeading.value);
}

// An AI tool can be uninstalled while the user is on its row.
watch(targets, () => handOffLostFocus(tools.value, focusTools));

function focusHeading() {
  focusScreenHeading(heading.value);
}

// Try again goes away while the Library is read again.
watch(
  () => state.value.view,
  () => handOffLostFocus(root.value, focusHeading)
);
const detectedCount = computed(
  () => targets.value.filter((target) => target.detected).length
);
defineExpose({
  focusHeading,
  focusTools,
  focusGitHub: () => focusScreenHeading(gitHubHeading.value),
});
</script>

<template>
  <div v-show="visible" ref="root" class="page settings-page">
    <header class="page-head">
      <h1 ref="heading">Settings</h1>
      <span class="small muted">Loadout {{ version }}</span>
    </header>
    <LibraryFailure
      v-if="state.view === 'failed'"
      :message="state.message"
      @retry="library.retry"
    />
    <p
      v-else-if="library.problemOn('settings')"
      role="alert"
      class="error-message"
    >
      {{ library.problemOn("settings") }}
    </p>
    <section
      ref="tools"
      class="settings-group"
      aria-labelledby="ai-tools-heading"
    >
      <div>
        <h2 id="ai-tools-heading" ref="toolsHeading">AI tools</h2>
        <p v-if="detectedCount" class="small muted">
          {{ enabledTargets.length }} of {{ detectedCount }} on
        </p>
      </div>
      <AiToolsPanel :visible="visible" />
    </section>
    <section class="settings-group" aria-labelledby="updates-heading">
      <h2 id="updates-heading">Skill updates</h2>
      <UpdateSettingsPanel :visible="visible" />
    </section>
    <section class="settings-group" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading">Appearance</h2>
      <AppearancePanel :visible="visible" />
    </section>
    <section
      v-if="platform === 'win32'"
      class="settings-group"
      aria-labelledby="windows-heading"
    >
      <h2 id="windows-heading">Windows</h2>
      <WindowsPanel :visible="visible" />
    </section>
    <section class="settings-group" aria-labelledby="github-heading">
      <h2 id="github-heading" ref="gitHubHeading">GitHub</h2>
      <GitHubPanel :visible="visible" />
    </section>
  </div>
</template>
