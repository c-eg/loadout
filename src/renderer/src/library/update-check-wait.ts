import { onMounted, onUnmounted, shallowRef } from "vue";
import type { UpdateCheckInterruption } from "../../../shared/loadout-bridge";
import { useLoadoutBridge } from "../loadout-bridge";

type GitHubWait = { reason: "github" | "reserve"; anonymous: boolean };
type WaitOrigin = "manual" | "failure" | "silent";
type CheckWait =
  | { kind: "pending"; origin: WaitOrigin }
  | { kind: "ready" }
  | {
      kind: "waiting";
      origin: WaitOrigin;
      retryAt: number;
      github?: GitHubWait;
      countdown: string;
      announcement: string;
    };

export function countdownLabel(seconds: number) {
  if (seconds >= 100 * 60)
    return `Check again in ${Math.ceil(seconds / 3600)}h`;
  return `Check again in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function useUpdateCheckWait() {
  const bridge = useLoadoutBridge();
  const wait = shallowRef<CheckWait>({ kind: "pending", origin: "silent" });
  let timer: number | undefined;
  let latest: Promise<UpdateCheckInterruption | undefined>;
  let disposed = false;

  // Align each tick to the deadline, including after sleep or a hidden tab.
  function displayWait(retryAt: number | undefined, github?: GitHubWait) {
    window.clearTimeout(timer);
    const now = Date.now();
    if (retryAt === undefined || retryAt <= now) {
      wait.value = { kind: "ready" };
      return;
    }
    const remaining = retryAt - now;
    wait.value = {
      kind: "waiting",
      origin: wait.value.kind === "ready" ? "silent" : wait.value.origin,
      retryAt,
      github,
      countdown: countdownLabel(Math.ceil(remaining / 1000)),
      announcement: `Check again at ${new Date(retryAt).toLocaleTimeString()}`,
    };
    timer = window.setTimeout(tick, remaining % 1000 || 1000);
  }

  function tick() {
    if (wait.value.kind === "waiting")
      displayWait(wait.value.retryAt, wait.value.github);
  }

  function refreshWait() {
    // A focus refresh can overtake the read restoring a failure. Give both
    // callers the latest interruption, even if the older read arrives last.
    const read: Promise<UpdateCheckInterruption | undefined> = bridge
      .getUpdateCheckState()
      .then(
        (state) => {
          if (disposed) return;
          if (read !== latest) return latest;
          if (state.kind === "waiting")
            displayWait(
              state.retryAt,
              state.reason === "github" || state.reason === "reserve"
                ? { reason: state.reason, anonymous: state.anonymous }
                : undefined
            );
          else displayWait(undefined);
          return state.interruption;
        },
        () => {
          // Keep the last deadline. The engine still enforces eligibility.
          if (disposed) return;
          if (read !== latest) return latest;
          if (wait.value.kind === "pending") wait.value = { kind: "ready" };
        }
      );
    latest = read;
    return read;
  }

  function afterCheck(origin: WaitOrigin) {
    wait.value =
      wait.value.kind === "waiting"
        ? { ...wait.value, origin }
        : { kind: "pending", origin };
    return refreshWait();
  }

  onMounted(() => {
    document.addEventListener("visibilitychange", tick);
  });
  onUnmounted(() => {
    disposed = true;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", tick);
  });
  return { wait, refreshWait, afterCheck, tick };
}
