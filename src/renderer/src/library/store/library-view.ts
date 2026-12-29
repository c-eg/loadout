import { onMounted, onUnmounted, shallowRef, watch, type Ref } from "vue";
import { messageOf } from "../../../../shared/error-message";
import type {
  Destination,
  LibraryOverview,
  LibrarySkill,
} from "../../../../shared/loadout-bridge";
import { useLoadoutBridge } from "../../loadout-bridge";

export type Activity =
  | { kind: "idle" }
  | { kind: "working"; screen: Destination; progress?: string };

export type LibraryView =
  | { view: "loading" }
  | { view: "failed"; message: string }
  | { view: "loaded"; overview: LibraryOverview; activity: Activity };

interface LibraryViewOptions {
  // Whether the user is doing nothing that a background read would disturb.
  mayRefresh(): boolean;
  onShown(overview: LibraryOverview): void;
}

// The Library as Loadout last read it, and every read of it. Something newer can
// arrive during a read, so only this decides whether what it read is shown.
export function useLibraryView({ mayRefresh, onShown }: LibraryViewOptions) {
  const bridge = useLoadoutBridge();
  const state = shallowRef<LibraryView>({ view: "loading" });

  function read() {
    return bridge.getLibraryOverview();
  }

  // Every change makes a new state, so this tells whether there has been one.
  function watchForChange() {
    const before = state.value;

    return () => state.value !== before;
  }

  function show(
    overview: LibraryOverview,
    activity: Activity = { kind: "idle" }
  ) {
    state.value = { view: "loaded", overview, activity };
    onShown(overview);
  }

  function setActivity(activity: Activity) {
    if (state.value.view === "loaded") {
      state.value = { ...state.value, activity };
    }
  }

  // Reads again if something newer has arrived by then, such as Skills that were
  // added meanwhile.
  async function readLatest(): Promise<LibraryOverview> {
    const hasChanged = watchForChange();
    const next = await read().catch((error: unknown) => {
      if (!hasChanged()) {
        throw error;
      }
    });

    return next && !hasChanged() ? next : readLatest();
  }

  let refreshPending = false;
  let refreshing = false;
  let disposed = false;

  async function refreshOnceIdle() {
    if (refreshing) {
      return;
    }

    refreshing = true;

    try {
      while (refreshPending && mayRefresh()) {
        refreshPending = false;
        const hasChanged = watchForChange();
        // Keep the last good read. Retry only on another request.
        const next = await read().catch(() => undefined);

        if (!next || disposed) {
          continue;
        }

        if (mayRefresh() && !hasChanged()) {
          show(next);
        } else {
          refreshPending = true;
        }
      }
    } finally {
      refreshing = false;
    }
  }

  function refresh() {
    if (disposed) {
      return;
    }

    refreshPending = true;
    void refreshOnceIdle();
  }

  async function load() {
    // This read covers any refresh asked for before it.
    refreshPending = false;

    try {
      show(await readLatest());
    } catch (error) {
      state.value = {
        view: "failed",
        message: `Loadout couldn't open your Library: ${messageOf(error)}`,
      };
    }
  }

  // Load again at once, so another request can't start a second retry that
  // lands after the user has moved on.
  function retry() {
    if (state.value.view !== "failed") {
      return false;
    }

    state.value = { view: "loading" };
    void load();

    return true;
  }

  // Shows them until it is safe to read everything again.
  function fillIn(added: LibrarySkill[]) {
    if (state.value.view !== "loaded") {
      return;
    }

    const { overview } = state.value;
    const known = new Set(overview.skills.map(({ name }) => name));
    const missing = added.filter(({ name }) => !known.has(name));

    if (!missing.length) {
      return;
    }

    const skills = [...overview.skills, ...missing];
    state.value = {
      ...state.value,
      overview: { ...overview, skills, upToDate: undefined },
    };
  }

  // The window regained focus, so files may have changed outside Loadout.
  function onFocus() {
    if (!retry()) {
      refresh();
    }
  }

  onMounted(() => {
    window.addEventListener("focus", onFocus);
    watch(
      () => (mayRefresh() ? state.value : undefined),
      () => void refreshOnceIdle()
    );
    void load();
  });
  onUnmounted(() => {
    disposed = true;
    refreshPending = false;
    window.removeEventListener("focus", onFocus);
  });

  return {
    state: state as Readonly<Ref<LibraryView>>,
    setActivity,
    load,
    retry,

    // For a question about how things are now, while a change is under way.
    async reread(): Promise<LibraryOverview> {
      const next = await readLatest();
      const { value } = state;
      show(next, value.view === "loaded" ? value.activity : undefined);

      return next;
    },

    // Installs run in the background, so what they add has to fit in with
    // whatever else is happening by then.
    async addSkills(added: LibrarySkill[]) {
      const hasChanged = watchForChange();
      const next = await read().catch(() => undefined);

      if (next && !hasChanged() && mayRefresh()) {
        return show(next);
      }

      fillIn(added);
      refresh();
    },

    // Lets an update check decide when to show what it read. Whatever else has
    // arrived since the read began is newer.
    async readForCheck() {
      const hasChanged = watchForChange();
      const next = await read();

      return {
        ...next,
        apply() {
          if (hasChanged()) {
            return false;
          }

          if (state.value.view === "loaded") {
            show(next);
          }

          return true;
        },
      };
    },
  };
}

export type ShownLibrary = ReturnType<typeof useLibraryView>;
