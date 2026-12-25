import { computed, nextTick, shallowRef, watch, watchEffect } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import { useLibrary } from "./library-store";

export type TargetId = Target["id"];

type LibraryPlace =
  // Asked for Updates before the Library was read, such as by a notification.
  | { kind: "opening"; updates?: boolean }
  | { kind: "setup" }
  | { kind: "updates" }
  | { kind: "list"; targetId?: TargetId }
  | { kind: "skill" | "unmanaged"; name: string; targetId?: TargetId }
  | { kind: "adding"; targetId?: TargetId };

// Which page of the Library the user is on, and what it is about.
export function useLibraryPlace(
  visible: () => boolean,
  scroller: () => HTMLElement | null | undefined
) {
  const library = useLibrary();
  const { state, skills, enabledTargets, unmanagedSkills } = library;
  const place = shallowRef<LibraryPlace>({ kind: "opening" });

  // A first launch starts with setup. The user leaves it by finishing or
  // skipping, not because their first choice made it look finished.
  watch(
    state,
    ({ view }) => {
      if (view !== "loaded" || place.value.kind !== "opening") return;
      if (!skills.value.length && !enabledTargets.value.length)
        place.value = { kind: "setup" };
      else place.value = { kind: place.value.updates ? "updates" : "list" };
    },
    { immediate: true }
  );
  watchEffect(() => {
    library.listShown.value = place.value.kind === "list";
    library.updatesShown.value = place.value.kind === "updates";
  });

  const targetId = computed(() =>
    "targetId" in place.value ? place.value.targetId : undefined
  );
  const target = computed(() =>
    enabledTargets.value.find(({ id }) => id === targetId.value)
  );
  const skill = computed(() => {
    const { value } = place;
    return value.kind === "skill"
      ? skills.value.find(({ name }) => name === value.name)
      : undefined;
  });
  // The same name in several AI tools.
  const unmanaged = computed(() => {
    const { value } = place;
    return value.kind === "unmanaged"
      ? unmanagedSkills.value.filter(({ name }) => name === value.name)
      : [];
  });
  const title = computed(() => {
    const { value } = place;
    if (value.kind === "setup") return "Set up Loadout";
    if (value.kind === "adding") return "Add Skills";
    if (value.kind === "updates") return "Updates";
    if (value.kind === "skill" || value.kind === "unmanaged") return value.name;
    return target.value?.name ?? "Library";
  });

  // Leaving the list for a page remembers where the user was in it.
  let listPosition = 0;
  async function go(next: LibraryPlace, top = 0) {
    if (place.value.kind === "list") listPosition = scroller()?.scrollTop ?? 0;
    place.value = next;
    await nextTick();
    const main = scroller();
    if (visible() && main) main.scrollTop = top;
  }

  return {
    place,
    targetId,
    target,
    skill,
    unmanaged,
    title,
    browsing: computed(
      () => place.value.kind !== "opening" && place.value.kind !== "setup"
    ),
    go,
    // The list as the user left it.
    returnToList() {
      return go({ kind: "list", targetId: targetId.value }, listPosition);
    },
  };
}
