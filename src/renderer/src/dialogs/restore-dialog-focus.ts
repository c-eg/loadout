import { nextTick, watch } from "vue";

// A check can disable and blur the trigger before the dialog mounts.
// Remember it through consecutive questions and any queued refresh.
export function useDialogFocusRestoration(
  activity: () => { kind: "idle" | "working" | "choosing" },
  focusFallback?: () => void
) {
  let pending:
    | {
        trigger: Element | null;
        asked: boolean;
        focusAfterClose?: Element | null;
      }
    | undefined;
  watch(activity, async ({ kind: current }, { kind: previous }) => {
    if (current !== "idle") {
      // One question directly after another replaced it from another screen.
      if (current === "choosing" && previous === "choosing")
        pending = undefined;
      pending ??= { trigger: document.activeElement, asked: false };
      if (current === "choosing") pending.asked = true;
      if (current === "working" && previous === "choosing") {
        // Native close() can return focus to the navigation button that
        // revealed a delayed question. Only a subsequent move is the user's.
        const request = pending;
        await nextTick();
        request.focusAfterClose = document.activeElement;
      }
      return;
    }

    // Dismissing the dialog can immediately start another read. Only
    // restore focus once the controls are enabled and the user hasn't moved on.
    await nextTick();
    if (activity().kind !== "idle") return;
    const restore = pending;
    pending = undefined;
    if (
      restore?.asked &&
      restore.trigger instanceof HTMLElement &&
      (previous === "choosing" ||
        document.activeElement === document.body ||
        document.activeElement === restore.focusAfterClose)
    ) {
      if (restore.trigger.isConnected) restore.trigger.focus();
      else focusFallback?.();
    }
  });
}
