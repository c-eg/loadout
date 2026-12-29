import { onUnmounted, ref, watchEffect } from "vue";
import type { Toast } from "../toasts";

function usePageHidden() {
  const hidden = ref(document.hidden);

  function sync() {
    hidden.value = document.hidden;
  }

  document.addEventListener("visibilitychange", sync);
  onUnmounted(() => document.removeEventListener("visibilitychange", sync));

  return hidden;
}

// Dismisses a confirmation once the user has had time to read it. Anything that
// went wrong stays until they dismiss it.
export function useToastTimer(
  isPaused: () => boolean,
  dismiss: (id: string) => void
) {
  const pageHidden = usePageHidden();

  // Returns a way to stop it, for when another message takes its place.
  return function start({ id, kind, action }: Toast) {
    if (kind === "warning" || kind === "error") {
      return;
    }

    // An action takes longer to read and reach than a confirmation.
    let remaining = action ? 10_000 : 4000;

    return watchEffect((onPause) => {
      if (isPaused() || pageHidden.value) {
        return;
      }

      const startedAt = performance.now();
      const timer = window.setTimeout(() => dismiss(id), remaining);
      onPause(() => {
        window.clearTimeout(timer);
        remaining -= performance.now() - startedAt;
      });
    });
  };
}
