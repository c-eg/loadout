<script setup lang="ts">
import { ref, watch } from "vue";
import type { SkillChoice, Target } from "../../../shared/loadout-bridge";
import TargetIcon from "../icons/TargetIcon.vue";
import { useLibrary } from "../library/library-store";
import RepositoryTicks from "../library/RepositoryTicks.vue";

const { visible } = defineProps<{ visible: boolean }>();
const library = useLibrary();
const { skills, enabledTargets, busy } = library;

type Kind = SkillChoice["kind"];
const labels = {
  picked: "Let me choose",
  every: "Turn on",
  repositories: "Turn on from some repositories",
} satisfies Record<Kind, string>;

// Their repositories are on screen, even while none is ticked. Until one is,
// nothing turns on by itself.
const choosing = ref(new Set<Target["id"]>());
watch(
  () => visible,
  () => choosing.value.clear()
);

function kindOf({ id, skillChoice }: Target): Kind {
  if (choosing.value.has(id)) return "repositories";
  return skillChoice?.kind ?? "picked";
}
function repositoriesOf({ skillChoice }: Target) {
  return skillChoice?.kind === "repositories" ? skillChoice.repositories : [];
}

function change(target: Target, event: Event) {
  const select = event.target as HTMLSelectElement;
  const kind = select.value as Kind;
  // It shows the new choice once that is saved.
  select.value = kindOf(target);
  if (busy.value) return;
  if (kind === "repositories") return follow(target, []);
  choosing.value.delete(target.id);
  library.saveSkillChoice(target, { kind });
}

function follow(target: Target, repositories: string[]) {
  choosing.value.add(target.id);
  if (repositories.length)
    library.saveSkillChoice(target, { kind: "repositories", repositories });
  else if ((target.skillChoice?.kind ?? "picked") !== "picked")
    library.saveSkillChoice(target, { kind: "picked" });
}
</script>

<template>
  <div class="card">
    <ul>
      <li
        v-for="target in enabledTargets"
        :key="target.id"
        class="set-row"
        :aria-label="target.name"
      >
        <TargetIcon :id="target.id" />
        <div class="set-label">
          <b>{{ target.name }}</b>
        </div>
        <select
          :aria-label="`New Skills in ${target.name}`"
          :value="kindOf(target)"
          :aria-disabled="busy || undefined"
          @change="change(target, $event)"
        >
          <option value="picked">{{ labels.picked }}</option>
          <option value="every">{{ labels.every }}</option>
          <option
            v-if="skills.length || kindOf(target) === 'repositories'"
            value="repositories"
          >
            {{ labels.repositories }}
          </option>
        </select>
        <template v-if="kindOf(target) === 'repositories'">
          <RepositoryTicks
            :skills="skills"
            :label="`Repositories for ${target.name}`"
            :busy="busy"
            :model-value="repositoriesOf(target)"
            @update:model-value="follow(target, $event)"
          />
          <p v-if="!repositoriesOf(target).length" class="small muted">
            Tick at least one repository.
          </p>
        </template>
      </li>
    </ul>
    <p class="set-row small muted">
      This decides what Add Skills ticks for you. You can still change it there.
    </p>
  </div>
</template>
