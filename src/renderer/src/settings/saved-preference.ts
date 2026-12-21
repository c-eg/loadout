import { nextTick, onMounted, shallowRef, watch, type Ref } from "vue";
import { messageOf } from "../../../shared/error-message";

type PreferenceState<T> =
  | { kind: "loading" }
  | { kind: "load-failed"; error: string }
  | { kind: "ready"; value: T }
  | { kind: "saving"; value: T; next: T }
  | { kind: "save-failed"; value: T; error: string };

// At high zoom a long error may not fit alongside the focused control.
export async function keepErrorInView(
  error: Readonly<Ref<HTMLElement | null>>,
  control: Element | null
) {
  await nextTick();
  if (!control || document.activeElement !== control) return;
  error.value?.scrollIntoView?.({ block: "nearest" });
  control.scrollIntoView?.({ block: "nearest" });
}

interface Preference<T> {
  read(): Promise<T>;
  write(value: T): Promise<void>;
  saved(value: T, previous: T): void;
  describeLoadFailure(message: string): string;
  describeSaveFailure(message: string, value: T, previous: T): string;
}

// Loads a preference, retries a failed read when Settings is shown again, and
// saves one change at a time. The value stays as saved until a save succeeds.
export function useSavedPreference<T>(
  visible: () => boolean,
  saveError: Readonly<Ref<HTMLElement | null>>,
  preference: Preference<T>
) {
  const state = shallowRef<PreferenceState<T>>({ kind: "loading" });

  async function load() {
    state.value = { kind: "loading" };
    try {
      state.value = { kind: "ready", value: await preference.read() };
    } catch (error) {
      state.value = {
        kind: "load-failed",
        error: preference.describeLoadFailure(messageOf(error)),
      };
    }
  }
  onMounted(load);
  watch(visible, (shown) => {
    if (shown && state.value.kind === "load-failed") void load();
  });

  async function save(next: T) {
    if (!("value" in state.value) || state.value.kind === "saving") return;
    const { value } = state.value;
    const control = document.activeElement;
    state.value = { kind: "saving", value, next };
    try {
      await preference.write(next);
      state.value = { kind: "ready", value: next };
      preference.saved(next, value);
    } catch (error) {
      state.value = {
        kind: "save-failed",
        value,
        error: preference.describeSaveFailure(messageOf(error), next, value),
      };
      await keepErrorInView(saveError, control);
    }
  }

  return { state, save };
}
