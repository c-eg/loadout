import { expect, type Locator } from "@playwright/test";

// Paint the computed backgrounds from the page up to the control, as it looks
// at the time. Hovering can change what is behind it.
export async function expectContrast(
  locator: Locator,
  part: "text" | "placeholder" | "border" | "fill" | "thumb" = "text"
) {
  const { outside, inside, ink } = await locator.evaluate((element, target) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d")!;

    function paint(color: string) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
    }

    function luminance() {
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (c) => {
        const s = c / 255;

        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });

      return r! * 0.2126 + g! * 0.7152 + b! * 0.0722;
    }

    const layers = [];

    for (let node = element.parentElement; node; node = node.parentElement) {
      layers.push(getComputedStyle(node).backgroundColor);
    }

    layers.toReversed().forEach(paint);
    const style = getComputedStyle(element);
    const surface = luminance();
    paint(style.backgroundColor);
    const fill = luminance();

    if (target === "border" && parseFloat(style.borderTopWidth)) {
      paint(style.borderTopColor);
    } else if (target === "thumb") {
      paint(getComputedStyle(element, "::after").backgroundColor);
    } else if (target === "placeholder") {
      paint(getComputedStyle(element, "::placeholder").color);
    } else if (target === "text") {
      paint(style.color);
    }

    return { outside: surface, inside: fill, ink: luminance() };
  }, part);

  function contrast(background: number) {
    return (
      (Math.max(ink, background) + 0.05) / (Math.min(ink, background) + 0.05)
    );
  }

  const ratio =
    part === "border"
      ? Math.min(contrast(inside), contrast(outside))
      : contrast(part === "fill" ? outside : inside);
  await expect(locator).toHaveCSS("opacity", "1");
  expect
    .soft(ratio, `${locator} ${part}`)
    .toBeGreaterThanOrEqual(
      part === "text" || part === "placeholder" ? 4.5 : 3
    );
}
