import { onMounted, onUnmounted, shallowRef } from "vue";
import { useLoadoutBridge } from "../loadout-bridge";

type CheckWait =
  | { kind: "pending" }
  | { kind: "ready" }
  | {
      kind: "waiting";
      retryAt: number;
      countdown: string;
      announcement: string;
    };

export function countdownLabel(seconds: number) {
  return `Check again in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function useUpdateCheckWait() {
  const bridge = useLoadoutBridge();
  const wait = shallowRef<CheckWait>({ kind: "pending" });
  let timer: number | undefined;
  let revision = 0;
  let disposed = false;

  // Align each tick to the deadline, including after sleep or a hidden tab.
  function displayWait(retryAt: number | undefined) {
    window.clearTimeout(timer);
    const now = Date.now();
    if (retryAt === undefined || retryAt <= now) {
      wait.value = { kind: "ready" };
      return;
    }
    const remaining = retryAt - now;
    wait.value = {
      kind: "waiting",
      retryAt,
      countdown: countdownLabel(Math.ceil(remaining / 1000)),
      announcement: `Check again at ${new Date(retryAt).toLocaleTimeString()}`,
    };
    timer = window.setTimeout(tick, remaining % 1000 || 1000);
  }

  function tick() {
    if (wait.value.kind === "waiting") displayWait(wait.value.retryAt);
  }

  async function refreshWait() {
    if (disposed) return;
    const read = ++revision;
    try {
      const state = await bridge.getUpdateCheckState();
      if (disposed || read !== revision) return;
      displayWait(state.kind === "waiting" ? state.retryAt : undefined);
      return state.interruption;
    } catch {
      // Keep the last deadline. The engine still enforces eligibility.
      if (read === revision && wait.value.kind === "pending")
        wait.value = { kind: "ready" };
    }
  }

  function afterCheck() {
    if (wait.value.kind === "ready") wait.value = { kind: "pending" };
    void refreshWait();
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
