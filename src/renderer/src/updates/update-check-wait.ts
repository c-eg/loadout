import { onMounted, onUnmounted, shallowRef } from "vue";
import type {
  UpdateCheckInterruption,
  UpdateCheckState,
} from "../../../shared/loadout-bridge";
import { clockTime } from "../../../shared/update-messages";
import { useLoadoutBridge } from "../loadout-bridge";

interface GitHubWait {
  reason: "github" | "reserve";
  anonymous: boolean;
}
type WaitOrigin = "manual" | "failure" | "silent";
export interface CheckWaiting {
  kind: "waiting";
  origin: WaitOrigin;
  retryAt: number;
  github?: GitHubWait;
  announcement: string;
}
export type CheckWait =
  { kind: "pending"; origin: WaitOrigin } | { kind: "ready" } | CheckWaiting;

// Browsers keep a timer in a signed 32-bit integer.
const longestTimer = 2 ** 31 - 1;

export function useUpdateCheckWait() {
  const bridge = useLoadoutBridge();
  const wait = shallowRef<CheckWait>({ kind: "pending", origin: "silent" });
  const lastCheckedAt = shallowRef<number>();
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
      announcement: `Check again at ${clockTime(retryAt)}`,
    };
    timer = window.setTimeout(catchUp, Math.min(retryAt - now, longestTimer));
  }

  // The deadline can pass during sleep or while the window is hidden.
  function catchUp() {
    if (wait.value.kind === "waiting") {
      displayWait(wait.value.retryAt, wait.value.github);
    }
  }

  function show(state: UpdateCheckState) {
    lastCheckedAt.value = state.lastCheckedAt;

    if (state.kind === "waiting") {
      displayWait(
        state.retryAt,
        state.reason === "github" || state.reason === "reserve"
          ? { reason: state.reason, anonymous: state.anonymous }
          : undefined
      );
    } else {
      displayWait(undefined);
    }

    return state.interruption;
  }

  function refreshWait() {
    catchUp();
    // A focus refresh can overtake the read restoring a failure. Give both
    // callers the latest interruption, even if the older read arrives last.
    const read: Promise<UpdateCheckInterruption | undefined> = bridge
      .getUpdateCheckState()
      .then(
        (state) => {
          if (disposed) {
            return;
          }

          return read === latest ? show(state) : latest;
        },
        () => {
          // Keep the last deadline. The engine still enforces eligibility.
          if (disposed) {
            return;
          }

          if (read !== latest) {
            return latest;
          }

          if (wait.value.kind === "pending") {
            wait.value = { kind: "ready" };
          }
        }
      );
    latest = read;

    return read;
  }

  // A check that didn't finish already says where that leaves the next one.
  function afterCheck(origin: WaitOrigin, state?: UpdateCheckState) {
    wait.value =
      wait.value.kind === "waiting"
        ? { ...wait.value, origin }
        : { kind: "pending", origin };

    if (state) {
      latest = Promise.resolve(show(state));
    } else {
      void refreshWait();
    }
  }

  onMounted(() => {
    document.addEventListener("visibilitychange", catchUp);
  });
  onUnmounted(() => {
    disposed = true;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", catchUp);
  });

  return {
    wait,
    lastCheckedAt,
    refreshWait,
    afterCheck,
    // For a failed check that couldn't say how far it got.
    latestInterruption: () => latest,
  };
}
