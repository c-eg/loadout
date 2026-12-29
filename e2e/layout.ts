import { expect, type Locator } from "@playwright/test";

export async function expectTargetSize(control: Locator) {
  const bounds = await control.boundingBox();
  expect(bounds!.width).toBeGreaterThanOrEqual(24);
  expect(bounds!.height).toBeGreaterThanOrEqual(24);
}

export async function expectFocusRing(control: Locator) {
  await expect(control).toBeFocused();
  const visible = await control.evaluate((el) => {
    const style = getComputedStyle(el);
    const bounds = el.getBoundingClientRect();
    const ring =
      parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);

    if (!el.matches(":focus-visible") || ring <= 0) {
      return false;
    }

    for (let node = el.parentElement; node; node = node.parentElement) {
      if (getComputedStyle(node).overflow === "visible") {
        continue;
      }

      const clip = node.getBoundingClientRect();

      if (
        bounds.left - ring < clip.left ||
        bounds.top - ring < clip.top ||
        bounds.right + ring > clip.right ||
        bounds.bottom + ring > clip.bottom
      ) {
        return false;
      }
    }

    return true;
  });
  expect(visible).toBe(true);
}
