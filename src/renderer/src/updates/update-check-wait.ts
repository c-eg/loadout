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
      announcement: string;
    };

// Browsers keep a timer in a signed 32-bit integer.
const longestTimer = 2 ** 31 - 1;

export function useUpdateCheckWait() {
  const bridge = useLoadoutBridge();
  const wait = shallowRef<CheckWait>({ kind: "pending", origin: "silent" });
  const lastCheckedAt = shallowRef<number>();
  const upToDate = shallowRef(false);
  let timer: number | undefined;
  let latest: Promise<UpdateCheckInterruption | undefined>;
  let disposed = false;

  function displayWait(retryAt: number | undefined, github?: GitHubWait) {
    window.clearTimeout(timer);
    const now = Date.now();
    if (retryAt === undefined || retryAt <= now) {
      wait.value = { kind: "ready" };
      return;
    }
    wait.value = {
      kind: "waiting",
      origin: wait.value.kind === "ready" ? "silent" : wait.value.origin,
      retryAt,
      github,
      announcement: `Check again at ${new Date(retryAt).toLocaleTimeString()}`,
    };
    timer = window.setTimeout(catchUp, Math.min(retryAt - now, longestTimer));
  }

  // The deadline can pass during sleep or while the window is hidden.
  function catchUp() {
    if (wait.value.kind === "waiting")
      displayWait(wait.value.retryAt, wait.value.github);
  }

  function refreshWait() {
    catchUp();
    // A focus refresh can overtake the read restoring a failure. Give both
    // callers the latest interruption, even if the older read arrives last.
    const read: Promise<UpdateCheckInterruption | undefined> = bridge
      .getUpdateCheckState()
      .then(
        (state) => {
          if (disposed) return;
          if (read !== latest) return latest;
          lastCheckedAt.value = state.lastCheckedAt;
          upToDate.value = !!state.upToDate;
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
    document.addEventListener("visibilitychange", catchUp);
  });
  onUnmounted(() => {
    disposed = true;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", catchUp);
  });
  return { wait, lastCheckedAt, upToDate, refreshWait, afterCheck };
}
