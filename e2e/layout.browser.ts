import { gate } from "../src/core/testing/gate";
import { expect, type Locator } from "@playwright/test";
import {
  collectionFiles,
  pdfToolsFiles,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { test } from "./renderer-fixture";
import { expectFocusRing, expectTargetSize } from "./layout";
import {
  checkForUpdates,
  dismissNotifications,
  installSkill,
  installSkills,
  libraryRow,
  openSettings,
  showScreen,
  waitForFontsAndFrame,
} from "./loadout-ui";

async function expectHoverCorners(row: Locator, radius: string) {
  const header = row
    .getByRole("button", { name: /^(Expand|Collapse) / })
    .locator("..");
  await header.hover();
  await expect(header).toHaveCSS("border-bottom-left-radius", radius);
  await expect(header).toHaveCSS("border-bottom-right-radius", radius);
}

test("expanding a script warning keeps Add Skills on a single scrollbar", async ({
  page,
  github,
}) => {
  await page.setViewportSize({ width: 640, height: 480 });
  github.publish("acme/tools", {
    files: {
      ...collectionFiles(["alpha", "beta", "delta", "gamma", "omega"]),
      "alpha/scripts/collect.py": "# example",
      "omega/scripts/format.sh": "# example",
    },
  });
  await page.getByRole("button", { name: "Add to Library" }).click();
  const input = page.getByRole("textbox", { name: "GitHub repository" });
  await input.fill("acme/tools");
  await input.press("Enter");
  const scripts = page
    .locator("summary")
    .filter({ hasText: "AI tools may run" });
  await expect(scripts).toHaveCount(2);
  await scripts.first().press("Enter");
  await expect(
    page
      .getByText("scripts/collect.py", { exact: true })
      .filter({ visible: true })
  ).toBeVisible();
  const main = page.getByRole("main");
  expect(await main.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(
    true
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollHeight - innerHeight
    )
  ).toBe(0);
});

test("a new completion notification keeps the focused Skill above the footer", async ({
  page,
  github,
}) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const { treeSha } = github.publish("acme/pdf-tools", {
    files: pdfToolsFiles,
  });
  github.publish("acme/tools", {
    files: collectionFiles(["one", "two", "three", "four", "five", "six"]),
  });
  const add = page.getByRole("button", { name: "Add to Library" });
  await add.click();
  const input = page.getByRole("textbox", { name: "GitHub repository" });
  await input.fill("acme/pdf-tools");
  await input.press("Enter");
  await page.getByRole("button", { name: "Review installation" }).click();
  await expect(add).toBeEnabled();
  const pending = gate();
  const choice = page.getByRole("checkbox", { name: "one" });
  try {
    github.pauseResponsesUntil(pending.waiting, treeSha);
    await add.press("Enter");
    await page.getByRole("button", { name: "Add Skill", exact: true }).click();
    await input.fill("acme/tools");
    await input.press("Enter");
    await page
      .getByRole("checkbox", { name: "Select all Skills" })
      .press("Space");
    await choice.press("Space");
    await choice.evaluate((el) => el.scrollIntoView({ block: "end" }));
    await expect(
      page.getByRole("region", { name: "Notifications" })
    ).toBeHidden();
  } finally {
    pending.release();
  }
  const toast = page.getByRole("region", { name: "Notifications" });
  await expect(toast).toBeVisible();
  await waitForFontsAndFrame(page);
  await expect(choice).toBeFocused();
  expect(
    await choice.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2) === el;
    })
  ).toBe(true);
  await expect(toast).toBeVisible();
});

test("the sticky Review installation action sits just above a completion notification", async ({
  page,
  github,
}) => {
  await page.setViewportSize({ width: 640, height: 480 });
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  github.publish("acme/tools", {
    files: collectionFiles(["one", "two", "three", "four", "five", "six"]),
  });
  await installSkill(page, "acme/pdf-tools", "pdf-tools");
  await page.getByRole("button", { name: "Add Skill" }).click();
  const input = page.getByRole("textbox", { name: "GitHub repository" });
  await input.fill("acme/tools");
  await input.press("Enter");
  await page
    .getByRole("checkbox", { name: "Select all Skills" })
    .press("Space");

  const action = page.getByRole("button", { name: "Review installation" });
  const toast = page.getByRole("region", { name: "Notifications" });
  await expect(action).toBeInViewport({ ratio: 1 });
  await toast.hover();
  const notice = (await toast.boundingBox())!;
  const pinned = (await action.boundingBox())!;
  expect(pinned.y + pinned.height).toBeLessThanOrEqual(notice.y);
  await action.click({ trial: true });
  await dismissNotifications(page);
  // The footer moves by exactly the space the notification occupied.
  const room = (await page.evaluate(() => innerHeight)) - notice.y;
  await expect
    .poll(async () => (await action.boundingBox())!.y)
    .toBeCloseTo(pinned.y + room, 0);
});

test("only a collapsed last visible Skill row has rounded bottom corners on hover", async ({
  page,
  github,
}) => {
  const slides = { "slides/SKILL.md": slidesFiles["SKILL.md"] };
  github.publish("acme/tools", {
    files: { ...slides, "pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"] },
  });
  await installSkills(page, "acme/tools", ["pdf-tools", "slides"]);
  const first = libraryRow(page, "pdf-tools");
  const last = libraryRow(page, "slides");

  await expectHoverCorners(first, "0px");
  await expectHoverCorners(last, "9px");
  await last.getByRole("button", { name: "Expand slides" }).click();
  await expectHoverCorners(last, "0px");
  await last.getByRole("button", { name: "Collapse slides" }).click();
  await expectHoverCorners(last, "9px");

  // Inspection temporarily shows just the affected row.
  github.publish("acme/tools", { files: slides });
  await checkForUpdates(page);
  await page.getByRole("button", { name: "View affected Skills" }).click();
  await expect(last).toBeHidden();
  await first.getByRole("button", { name: "Collapse pdf-tools" }).click();
  await expectHoverCorners(first, "9px");
  await page.getByRole("button", { name: "Show all Skills" }).click();
  await expectHoverCorners(first, "0px");
});

test("repository and Skill chevrons use the same transition and respect reduced motion", async ({
  page,
  github,
}) => {
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const row = await installSkill(page, "acme/pdf-tools", "pdf-tools");
  const group = page.getByRole("button", { name: /^acme\/pdf-tools/ });
  const skill = row.getByRole("button", { name: /^Expand/ });
  const chevrons = [group.locator("svg").first(), skill.locator("svg")];
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const icon of chevrons) {
    await expect(icon).toHaveCSS("transition-property", "transform");
    await expect(icon).toHaveCSS("transition-duration", "0.12s");
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const icon of chevrons) {
    await expect(icon).toHaveCSS("transition-duration", "0s");
  }
});

test("reduced motion stops switch and Add Skill disclosure transitions", async ({
  page,
  github,
}) => {
  await openSettings(page);
  const toggle = page.getByRole("switch", { name: "Auto-apply updates" });
  await expectTargetSize(toggle);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(toggle).toHaveCSS("transition-duration", "0s");
  expect(
    await toggle.evaluate(
      (el) => getComputedStyle(el, "::after").transitionDuration
    )
  ).toBe("0s");
  await showScreen(page, "Library");
  github.publish("acme/collection", {
    files: {
      "forms/SKILL.md": pdfToolsFiles["SKILL.md"],
      "slides/SKILL.md": slidesFiles["SKILL.md"],
    },
  });
  await page.getByRole("button", { name: "Add to Library" }).click();
  await page
    .getByRole("textbox", { name: "GitHub repository" })
    .fill("acme/collection");
  await page.getByRole("button", { name: "Find Skill" }).click();
  const files = page.locator("summary").first();
  await expect(files.locator("svg")).toHaveCSS("transition-duration", "0s");
  await expectTargetSize(files);
  await page.getByRole("checkbox", { name: "Select all Skills" }).press("Tab");
  const pdf = page.getByRole("checkbox", { name: "pdf-tools" });
  await expectFocusRing(pdf);
  await page.keyboard.press("Tab");
  await expectFocusRing(files);
  const folder = page.getByText("forms", { exact: true });
  await expect(folder).toBeHidden();
  const before = await files.boundingBox();
  const checkbox = await pdf.boundingBox();
  expect(before!.y).toBeLessThanOrEqual(checkbox!.y);
  expect(before!.y + before!.height).toBeGreaterThanOrEqual(
    checkbox!.y + checkbox!.height
  );
  await files.press("Enter");
  await expect(folder).toBeVisible();
  await expect(files).toBeFocused();
  expect(await files.boundingBox()).toEqual(before);
  await expect(pdf).not.toBeChecked();
  await expect(page.getByRole("list", { name: "Files" })).toHaveText(
    "SKILL.md"
  );
});

for (const { panel, method, role, name } of [
  { panel: "theme", method: "setAppearance", role: "radio", name: "Dark" },
  {
    panel: "window",
    method: "setWindowSettings",
    role: "switch",
    name: "Close to tray",
  },
] as const)
  test(`a failed ${panel} setting stays in view beside its focused control`, async ({
    page,
  }) => {
    test.skip(
      panel === "window" && process.platform !== "win32",
      "Only Windows has window settings."
    );
    await page.evaluate((key) => {
      Object.assign(window.loadout, {
        [key]: () => Promise.reject(new Error("The disk is full.")),
      });
    }, method);
    await openSettings(page);
    const control = page.getByRole(role, { name });
    await expect(control).toBeVisible();
    await page.setViewportSize({ width: 320, height: 200 });
    await control.evaluate((el) => el.scrollIntoView({ block: "end" }));
    await control.focus();
    await control.press("Space");
    const error = page.getByRole("alert").filter({ hasText: "disk is full" });
    await expect(error).toBeInViewport({ ratio: 1 });
    await expect(control).toBeInViewport({ ratio: 1 });
    await expect(control).toBeFocused();
  });
