import { onMounted, onUnmounted, shallowRef } from "vue";
import { useLoadoutBridge } from "../loadout-bridge";

export function useUpdateCheckWait() {
  const bridge = useLoadoutBridge();
  const countdown = shallowRef<string>();
  const announcement = shallowRef<string>();
  let retryAt: number | undefined;
  let timer: number | undefined;
  let revision = 0;
  let disposed = false;

  // Align each tick to the deadline, including after sleep or a hidden tab.
  function tick() {
    window.clearTimeout(timer);
    const remaining = retryAt === undefined ? 0 : retryAt - Date.now();
    if (remaining <= 0) {
      countdown.value = undefined;
      announcement.value = undefined;
      return;
    }
    const seconds = Math.ceil(remaining / 1000);
    countdown.value = `Check again in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    timer = window.setTimeout(tick, remaining % 1000 || 1000);
  }

  async function refreshWait() {
    if (disposed) return;
    const read = ++revision;
    try {
      const state = await bridge.getUpdateCheckState();
      if (disposed || read !== revision) return;
      retryAt = state.kind === "waiting" ? state.retryAt : undefined;
      if (retryAt !== undefined)
        announcement.value = `Check again at ${new Date(retryAt).toLocaleTimeString()}`;
      tick();
      return state.interruption;
    } catch {
      // Keep the last deadline. The engine still enforces eligibility.
    }
  }

  onMounted(() => {
    document.addEventListener("visibilitychange", tick);
  });
  onUnmounted(() => {
    disposed = true;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", tick);
  });
  return { countdown, announcement, refreshWait, tick };
}
