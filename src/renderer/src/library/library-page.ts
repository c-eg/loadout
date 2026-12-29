import { computed, nextTick, shallowRef, watch, watchEffect } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import { useLibrary } from "./library-store";

export type TargetId = Target["id"];

type LibraryPage =
  // Asked for Updates before the Library was read, such as by a notification.
  | { kind: "opening"; updates?: boolean }
  | { kind: "setup" }
  | { kind: "updates" }
  | { kind: "list"; targetId?: TargetId }
  | { kind: "skill" | "unmanaged"; name: string; targetId?: TargetId }
  | { kind: "adding"; targetId?: TargetId };

export function useLibraryPage(
  visible: () => boolean,
  scroller: () => HTMLElement | null | undefined
) {
  const library = useLibrary();
  const { state, skills, enabledTargets, unmanagedSkills } = library;
  const page = shallowRef<LibraryPage>({ kind: "opening" });

  // A first launch starts with setup. The user leaves it by finishing or
  // skipping, not because their first choice made it look finished.
  watch(
    state,
    ({ view }) => {
      if (view !== "loaded" || page.value.kind !== "opening") {
        return;
      }

      if (!skills.value.length && !enabledTargets.value.length) {
        page.value = { kind: "setup" };
      } else {
        page.value = { kind: page.value.updates ? "updates" : "list" };
      }
    },
    { immediate: true }
  );
  watchEffect(() => {
    library.listShown.value = page.value.kind === "list";
    library.updatesShown.value = page.value.kind === "updates";
  });

  const targetId = computed(() =>
    "targetId" in page.value ? page.value.targetId : undefined
  );
  const target = computed(() =>
    enabledTargets.value.find(({ id }) => id === targetId.value)
  );
  const skill = computed(() => {
    const { value } = page;

    return value.kind === "skill"
      ? skills.value.find(({ name }) => name === value.name)
      : undefined;
  });
  const unmanaged = computed(() => {
    const { value } = page;

    return value.kind === "unmanaged"
      ? unmanagedSkills.value.filter(({ name }) => name === value.name)
      : [];
  });
  const title = computed(() => {
    const { value } = page;

    if (value.kind === "setup") {
      return "Set up Loadout";
    }

    if (value.kind === "adding") {
      return "Add Skills";
    }

    if (value.kind === "updates") {
      return "Updates";
    }

    if (value.kind === "skill" || value.kind === "unmanaged") {
      return value.name;
    }

    return target.value?.name ?? "Library";
  });

  // Leaving the list for a page remembers where the user was in it.
  let listPosition = 0;

  async function go(next: LibraryPage, top = 0) {
    if (page.value.kind === "list") {
      listPosition = scroller()?.scrollTop ?? 0;
    }

    page.value = next;
    await nextTick();
    const main = scroller();

    if (visible() && main) {
      main.scrollTop = top;
    }
  }

  return {
    page,
    targetId,
    target,
    skill,
    unmanaged,
    title,
    browsing: computed(
      () => page.value.kind !== "opening" && page.value.kind !== "setup"
    ),
    go,
    // The list as the user left it.
    returnToList() {
      return go({ kind: "list", targetId: targetId.value }, listPosition);
    },
  };
}
