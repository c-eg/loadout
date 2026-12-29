import { computed, ref } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import { useLibrary } from "../library/library-store";
import type { InstallJob } from "../library/skill-installs";

export function useToolChoices(review?: InstallJob) {
  const { enabledTargets } = useLibrary();
  const ticks = ref(
    new Set<Target["id"]>(review?.batch.targets.map(({ id }) => id))
  );

  function isTicked({ id }: Target) {
    return ticks.value.has(id);
  }

  function tick({ id }: Target, on: boolean) {
    if (on) {
      ticks.value.add(id);
    } else {
      ticks.value.delete(id);
    }
  }

  const unticked = computed(() =>
    enabledTargets.value.filter((target) => !isTicked(target))
  );

  return {
    ticks,
    isTicked,
    tick,
    ticked: computed(() => enabledTargets.value.filter(isTicked)),
    unticked,
    tickAll() {
      const on = unticked.value.length > 0;

      for (const target of enabledTargets.value) {
        tick(target, on);
      }
    },
    clear() {
      ticks.value.clear();
    },
  };
}

export type ToolChoices = ReturnType<typeof useToolChoices>;
