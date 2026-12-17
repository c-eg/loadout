import { nextTick, watch, type WatchSource } from "vue";

// A preflight check can disable and blur the trigger before the dialog mounts.
// Keep it through consecutive questions and wait for controls to be enabled again.
export function useDialogFocusRestoration(
  working: WatchSource<boolean>,
  choosing: WatchSource<boolean>
) {
  let trigger: Element | null = null;
  let asked = false;
  watch([working, choosing], async ([busy, open], [wasBusy, wasOpen]) => {
    if (!wasBusy && !wasOpen) trigger = document.activeElement;
    if (open) asked = true;
    if (busy || open) return;

    const restore = asked && trigger;
    trigger = null;
    asked = false;
    if (restore instanceof HTMLElement) {
      await nextTick();
      if (wasOpen || document.activeElement === document.body) restore.focus();
    }
  });
}
