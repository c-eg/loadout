import { nextTick, watch } from "vue";

// A check can disable and blur the trigger before the dialog mounts.
// Remember it through consecutive questions and any queued refresh.
export function useDialogFocusRestoration(
  phase: () => "idle" | "working" | "choosing",
  focusFallback?: () => void
) {
  let pending: { trigger: Element | null; asked: boolean } | undefined;
  watch(phase, async (current, previous) => {
    if (current !== "idle") {
      pending ??= { trigger: document.activeElement, asked: false };
      if (current === "choosing") pending.asked = true;
      return;
    }

    // Dismissing the dialog can immediately start another read. Only
    // restore focus once the controls are enabled and the user hasn't moved on.
    await nextTick();
    if (phase() !== "idle") return;
    const restore = pending;
    pending = undefined;
    if (
      restore?.asked &&
      restore.trigger instanceof HTMLElement &&
      (previous === "choosing" || document.activeElement === document.body)
    ) {
      if (restore.trigger.isConnected) restore.trigger.focus();
      else focusFallback?.();
    }
  });
}
