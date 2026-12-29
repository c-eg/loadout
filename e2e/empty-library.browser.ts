import { expect, type Page } from "@playwright/test";
import { slidesFiles } from "../src/core/testing/skill-fixtures";
import {
  dismissNotifications,
  installSkill,
  openSkill,
  waitForFontsAndFrame,
} from "./loadout-ui";
import { test } from "./renderer-fixture";

function emptyTitle(page: Page) {
  return page.getByRole("heading", { name: "Your Library is empty" });
}

function addButton(page: Page) {
  return page.getByRole("main").getByRole("button", { name: "Add Skills" });
}

function picture(page: Page) {
  return page.locator(".empty-picture");
}

test("an empty Library fits its page at any size", async ({ page }) => {
  await expect(emptyTitle(page)).toBeVisible();

  for (const [width, height] of [
    [960, 700],
    [960, 581],
    [640, 480],
    [320, 240],
  ] as const) {
    await page.setViewportSize({ width, height });
    expect(
      await page
        .getByRole("main")
        .evaluate((el) => el.scrollHeight - el.clientHeight),
      `${width} × ${height}`
    ).toBe(0);
  }

  // The smallest window at 500% zoom, where the button only just fits.
  await page.setViewportSize({ width: 128, height: 96 });
  expect((await addButton(page).boundingBox())!.height).toBe(44);
});

test("an empty Library shows where focus is while its page heading is hidden", async ({
  page,
}) => {
  // The heading is what gets focus, and the visible title shows the outline.
  await page.getByRole("link", { name: "Skip to main content" }).press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(emptyTitle(page)).toHaveCSS("outline-style", "solid");
});

test("an empty Library stays where it is when a notification leaves", async ({
  page,
  github,
}) => {
  github.publish("acme/slides", { files: slidesFiles });
  await installSkill(page, "acme/slides", "slides");
  await dismissNotifications(page);
  await openSkill(page, "slides");
  const remove = { name: /^Remove from Library/ };
  await page.getByRole("button", remove).click();
  await page.getByRole("alertdialog").getByRole("button", remove).click();
  await expect(emptyTitle(page)).toBeVisible();
  await expect(page.locator(".toast")).toBeVisible();

  async function places() {
    const found = [];

    for (const [width, height] of [
      [960, 700],
      [960, 581],
    ] as const) {
      await page.setViewportSize({ width, height });
      await waitForFontsAndFrame(page);
      found.push(await addButton(page).boundingBox());
    }

    return found;
  }

  const before = await places();

  // In windows with no room to spare, the button can still be used.
  for (const [width, height] of [
    [800, 200],
    [320, 240],
  ] as const) {
    await page.setViewportSize({ width, height });
    await addButton(page).click({ trial: true, timeout: 1000 });
  }

  await expect(page.locator(".toast")).toBeVisible();
  await dismissNotifications(page);
  await expect(page.locator(".toast")).toHaveCount(0);
  expect(await places()).toEqual(before);
});

test("an empty Library only makes room for notifications that would cover it", async ({
  page,
}) => {
  // Text is wider on some platforms, so real ones differ in height.
  function pretendNotifications(height: number) {
    return page
      .getByRole("main")
      .evaluate(
        (el, room) => el.style.setProperty("--toast-room", `${room}px`),
        height
      );
  }

  async function top() {
    return (await addButton(page).boundingBox())!.y;
  }

  await page.setViewportSize({ width: 667, height: 333 });
  const below = await top();
  await pretendNotifications(76);
  expect(await top()).toBe(below);
  await pretendNotifications(120);
  expect(await top()).toBeLessThan(below);

  // Notifications are 360px wide, 16px from the edge.
  await page.setViewportSize({ width: 1180, height: 600 });
  await pretendNotifications(0);
  const beside = await top();
  await pretendNotifications(180);
  expect(await top()).toBe(beside);
  const title = (await emptyTitle(page).boundingBox())!;
  expect(title.x + title.width).toBeLessThan(1180 - 376);
});

test("an empty Library's picture follows reduced motion and High Contrast", async ({
  page,
}) => {
  const layer = page.locator(".next-layer");
  await addButton(page).hover();
  await expect(layer).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 20)");
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
  await expect(layer).toHaveCSS("transform", "none");
  const [stroke, text] = await picture(page).evaluate((el) => {
    const sample = document.createElement("span");
    sample.style.color = "CanvasText";
    document.body.append(sample);

    return [getComputedStyle(el).stroke, getComputedStyle(sample).color];
  });
  expect(stroke).toBe(text);
});

test("an empty Library keeps its heading above Skills added outside Loadout", async ({
  page,
}) => {
  await expect(picture(page)).toBeVisible();
  await page.evaluate(() => {
    const { getLibraryOverview } = window.loadout;
    Object.assign(window.loadout, {
      async getLibraryOverview() {
        const overview = await getLibraryOverview();
        const target = overview.targets[0]!;
        Object.assign(target, { enabled: true, detected: true });
        const { id, name } = target;
        const unmanagedSkills = [
          { name: "notes", folder: "/notes", target: { id, name } },
        ];

        return { ...overview, unmanagedSkills };
      },
    });
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByRole("button", { name: "notes" })).toBeVisible();
  await expect(picture(page)).toHaveCount(0);
  await expect(emptyTitle(page)).toBeVisible();
  const heading = page.getByRole("heading", { level: 1, name: "All Skills" });
  expect((await heading.boundingBox())!.height).toBeGreaterThan(20);
});
