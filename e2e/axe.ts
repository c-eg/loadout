import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { waitForFontsAndFrame } from "./loadout-ui";

export async function expectTheme(page: Page, theme: "light" | "dark") {
  await expect
    .poll(() =>
      page.evaluate(
        (choice) => matchMedia(`(prefers-color-scheme: ${choice})`).matches,
        theme
      )
    )
    .toBe(true);
}

export async function scan(page: Page, state: string) {
  await test.step(state, async () => {
    await waitForFontsAndFrame(page);
    const { violations } = await new AxeBuilder({ page })
      // Electron has a single renderer. Finish in it without opening a blank window.
      .setLegacyMode()
      .withTags([
        "wcag2a",
        "wcag2aa",
        "wcag21a",
        "wcag21aa",
        "wcag22aa",
        "best-practice", // Includes heading order and landmarks.
      ])
      .analyze();
    const failures = violations.map(({ id, nodes }) => ({
      id,
      nodes: nodes.map(({ target, failureSummary }) => ({
        target,
        failureSummary,
      })),
    }));
    expect.soft(failures, state).toEqual([]);
  });
}
