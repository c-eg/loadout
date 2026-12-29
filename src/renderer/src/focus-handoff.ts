import { nextTick } from "vue";

// Call during the state change, before Vue patches the DOM. Chromium can
// blur a removed, hidden or natively disabled control. Never redirect focus
// if the user or another focus handler has already chosen a destination.
export async function handOffLostFocus(
  container: Element | null,
  fallback: () => void
) {
  const focused = document.activeElement;

  if (!focused || !container?.contains(focused)) {
    return;
  }

  await nextTick();

  if (
    document.activeElement === document.body ||
    (document.activeElement === focused &&
      (focused.matches(":disabled") || focused.checkVisibility?.() === false))
  ) {
    fallback();
  }
}

// For a list whose rows can go away. Continue with the row that takes the lost
// one's place or, at the end of the list, the one before it.
export function handOffRowFocus(
  container: Element | null,
  rows: string,
  isShown: () => boolean,
  fallback: () => void
) {
  const row = document.activeElement?.closest(rows);
  const nearest = [row, row?.nextElementSibling, row?.previousElementSibling];

  return handOffLostFocus(container, () => {
    if (!isShown()) {
      return;
    }

    const control = nearest
      .find((item) => item?.isConnected)
      ?.querySelector<HTMLElement>("button, input");

    if (control) {
      control.focus();
    } else {
      fallback();
    }
  });
}
