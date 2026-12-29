import { nextTick, watch } from "vue";

// For the questions on one screen. A check can disable and blur the trigger
// before the dialog mounts. Remember it through consecutive questions and any
// queued refresh.
export function useDialogFocusRestoration(
  phase: () => "idle" | "working" | "choosing",
  shown: () => boolean,
  focusFallback: () => void
) {
  let pending:
    | {
        trigger: Element | null;
        asked: boolean;
        focusAfterClose?: Element | null;
      }
    | undefined;
  watch(phase, async (current, previous) => {
    if (current !== "idle") {
      pending ??= { trigger: document.activeElement, asked: false };

      if (current === "choosing") {
        pending.asked = true;
      }

      if (previous === "choosing") {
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

    if (phase() !== "idle") {
      return;
    }

    const restore = pending;
    pending = undefined;

    if (
      shown() &&
      restore?.asked &&
      restore.trigger instanceof HTMLElement &&
      (previous === "choosing" ||
        document.activeElement === document.body ||
        document.activeElement === restore.focusAfterClose)
    ) {
      const { trigger } = restore;

      // The trigger's page can stay in the DOM, hidden, after the user leaves
      // it.
      if (trigger.isConnected && trigger.checkVisibility?.() !== false) {
        trigger.focus();
      } else {
        focusFallback();
      }
    }
  });
}
