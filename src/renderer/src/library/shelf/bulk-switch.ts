import { computed } from "vue";
import type { LibrarySkill, Target } from "../../../../shared/loadout-bridge";
import { useLibrary } from "../library-store";
import { copyIn, isOn } from "../skill-places";
import type { ShelfSkills } from "./shelf-skills";
import { repositoryKey } from "./skill-sections";

// The buttons for many Skills act on what the list shows, so a filter or a
// search narrows them too. Looking at what's on, there's only turning it off.
export function useBulkSwitch(
  shownTarget: () => Target | undefined,
  { filter, searching, listed }: ShelfSkills
) {
  const library = useLibrary();
  const turningOff = computed(() => filter.value === "on");

  function changeable(some: LibrarySkill[]) {
    const target = shownTarget();
    if (!target) return [];
    // Edited copies stay, and those with their own version need an answer each.
    return some.filter((skill) =>
      turningOff.value
        ? copyIn(skill, target) === "synced"
        : !isOn(skill, target) && !library.hasOwnVersion(skill.name, target)
    );
  }

  function change(some: LibrarySkill[]) {
    const target = shownTarget();
    if (!target || library.busy.value) return;
    const skillNames = some.map(({ name }) => name);
    if (turningOff.value)
      library.ask({ kind: "turn-off-skills", target, skillNames });
    else library.turnOnSkills(target, skillNames);
  }

  function hasSomeOn(some: LibrarySkill[]) {
    const target = shownTarget();
    return !!target && some.some((skill) => isOn(skill, target));
  }

  function describeMany(shown: LibrarySkill[], count: number) {
    if (searching.value && count > 1) return `these ${count}`;
    if (count === shown.length) return `all ${count}`;
    return hasSomeOn(shown) && !turningOff.value
      ? `the other ${count}`
      : `${count}`;
  }

  // Nothing if there is no button to show.
  function labelFor(shown: LibrarySkill[], ready: number) {
    // One Skill has its switch to turn it off.
    if (turningOff.value)
      return ready > 1 ? `Turn off ${describeMany(shown, ready)}…` : "";
    if (ready === 1 && shown.length === 1) return "Turn it on";
    if (ready === 1 && hasSomeOn(shown)) return "Turn on the other one";
    return ready ? `Turn on ${describeMany(shown, ready)}` : "";
  }

  // Several repositories have something to change, so offer them together.
  const everything = computed(() => {
    const ready = changeable(listed.value);
    if (new Set(ready.map(repositoryKey)).size < 2) return undefined;
    const what = `${describeMany(listed.value, ready.length)} Skills`;
    return {
      label: turningOff.value ? `Turn off ${what}…` : `Turn on ${what}`,
      act: () => change(ready),
    };
  });

  return { changeable, change, labelFor, everything };
}

export type BulkSwitch = ReturnType<typeof useBulkSwitch>;
