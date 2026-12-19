import { nextTick } from "vue";

// Call during the state change, before Vue patches the DOM. Chromium can
// blur a removed, hidden or natively disabled control. Never redirect focus
// if the user or another focus handler has already chosen a destination.
export async function handOffLostFocus(
  container: Element | null,
  fallback: () => void
) {
  const focused = document.activeElement;
  if (!focused || !container?.contains(focused)) return;
  await nextTick();
  if (
    document.activeElement === document.body ||
    (document.activeElement === focused &&
      (focused.matches(":disabled") || focused.checkVisibility?.() === false))
  )
    fallback();
}
