import { computed, reactive, watch } from "vue";
import type { LibrarySkill, Target } from "../../../../shared/loadout-bridge";
import { countLabel } from "../../count-label";
import { useLibrary } from "../library-store";
import type { BulkSwitch } from "./bulk-switch";
import type { ShelfSkills } from "./shelf-skills";
import { repositoryKey, repositorySections } from "./skill-sections";

function describeTally(total: number, on: number, ready: number) {
  if (!total) return "";
  if (on === total) return `All ${total} on`;
  if (!on) return ready === total ? "" : `None of ${total} on`;
  return `${on} of ${total} on`;
}

// The list's Skills by repository, and which of them are open.
export function useShelfSections(
  shownTarget: () => Target | undefined,
  shelf: ShelfSkills,
  bulk: BulkSwitch
) {
  const { installs } = useLibrary();
  const { query, filter, words, listed, incoming, incomingNames } = shelf;
  const looking = computed(() => shelf.searching.value || shelf.narrowed.value);

  function countShown(shown: number, total: number) {
    if (!total) return "";
    return `${looking.value ? `${shown} of ` : ""}${countLabel(total, "Skill")}`;
  }

  const sections = computed(() =>
    repositorySections([...listed.value, ...incoming.value]).map((section) => {
      const inRepository = (skill: LibrarySkill) =>
        repositoryKey(skill) === section.key;
      const total = shelf.shownSkills.value.filter(inRepository).length;
      const on = shelf.on.value.filter(inRepository).length;
      const shown = listed.value.filter(inRepository);
      const ready = bulk.changeable(shown);
      return {
        ...section,
        tally: shownTarget()
          ? describeTally(total, on, ready.length)
          : countShown(shown.length, total),
        action: bulk.labelFor(shown, ready.length),
        act: () => bulk.change(ready),
      };
    })
  );

  // An AI tool with several repositories starts as an overview of them. Looking
  // for something opens them all. Closing one then lasts only as long as that.
  const toggled = reactive(new Map<string, boolean>());
  const placeKey = (key: string) =>
    JSON.stringify([shownTarget()?.id, filter.value, words.value, key]);
  function isExpanded(key: string) {
    return (
      toggled.get(placeKey(key)) ??
      (looking.value || !shownTarget() || sections.value.length === 1)
    );
  }
  function toggleSection(key: string) {
    toggled.set(placeKey(key), !isExpanded(key));
  }

  // Reveal what the user just asked Loadout to add.
  watch(incomingNames, (_, previous) => {
    const added = installs.rows.value.filter(
      ({ skill }) => !previous.has(skill.name)
    );
    if (!added.length) return;
    query.value = "";
    filter.value = "all";
    for (const row of added) toggled.set(placeKey(repositoryKey(row)), true);
  });

  return { sections, isExpanded, toggleSection };
}
