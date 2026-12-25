import { computed, shallowRef, watch } from "vue";
import { reserveMessage } from "./check-messages";
import { timeAgo } from "./time-ago";
import type { UpdateChecks } from "./update-checks";

// When Loadout last checked or can check again, and why it has to wait.
export function useCheckLine(
  visible: () => boolean,
  { wait, lastCheckedAt }: UpdateChecks
) {
  const now = shallowRef(Date.now());
  function readClock() {
    now.value = Date.now();
  }
  watch(
    () => [visible(), lastCheckedAt.value, wait.value.kind],
    (_, _previous, onCleanup) => {
      if (!visible()) return;
      readClock();
      const timer = window.setInterval(readClock, 60_000);
      onCleanup(() => window.clearInterval(timer));
    },
    { immediate: true }
  );

  const checkLine = computed(() => {
    if (wait.value.kind === "waiting") return wait.value.announcement;
    return lastCheckedAt.value === undefined
      ? "Not checked yet"
      : `Last checked ${timeAgo(lastCheckedAt.value, now.value)}`;
  });
  const waitReason = computed(() => {
    const github =
      wait.value.kind === "waiting" ? wait.value.github : undefined;
    if (!github) return "";
    return github.reason === "reserve"
      ? reserveMessage
      : "GitHub's rate limit is preventing more checks.";
  });

  return { checkLine, waitReason };
}
