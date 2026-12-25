import { computed, shallowRef, type Ref } from "vue";
import type { Destination, ScreenId } from "../../../../shared/loadout-bridge";
import { hasAvailableUpdate } from "../skill-status";
import type { Activity, LibraryView } from "./library-view";

// What Loadout last read, what it is doing and where the user is. Everything
// else in the store works from this.
export function createLibraryState(
  state: Readonly<Ref<LibraryView>>,
  screen: Readonly<Ref<ScreenId>>
) {
  // Whether the Library's list, with any installs in it, is on screen.
  const listShown = shallowRef(false);
  // Updates is a page of the Library, but keeps its own questions and problems.
  const updatesShown = shallowRef(false);
  const currentPlace = computed<Destination>(() =>
    screen.value === "library" && updatesShown.value ? "updates" : screen.value
  );

  const overview = computed(() =>
    state.value.view === "loaded" ? state.value.overview : undefined
  );
  const skills = computed(() => overview.value?.skills ?? []);
  const targets = computed(() => overview.value?.targets ?? []);
  const activity = computed<Activity>(() =>
    state.value.view === "loaded" ? state.value.activity : { kind: "idle" }
  );

  return {
    state,
    listShown,
    updatesShown,
    currentPlace,
    overview,
    skills,
    targets,
    enabledTargets: computed(() =>
      targets.value.filter((target) => target.enabled)
    ),
    unmanagedSkills: computed(() => overview.value?.unmanagedSkills ?? []),
    upToDate: computed(() => !!overview.value?.upToDate),
    newVersionCount: computed(
      () => skills.value.filter(hasAvailableUpdate).length
    ),
    activity,
    busy: computed(() => activity.value.kind === "working"),
  };
}

export type LibraryState = ReturnType<typeof createLibraryState>;
