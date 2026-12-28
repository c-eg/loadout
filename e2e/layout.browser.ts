import { gate } from "../src/core/testing/gate";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  collectionFiles,
  namedSkillFiles,
  pdfToolsFiles,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { test } from "./renderer-fixture";
import { expectFocusRing, expectTargetSize } from "./layout";
import {
  checkForUpdates,
  dismissNotifications,
  findSkills,
  installSkill,
  libraryRow,
  openLibrary,
  openSettings,
  openSkill,
  openTool,
  openUpdates,
  waitForFontsAndFrame,
} from "./loadout-ui";

const several = ["one", "two", "three", "four", "five", "six"];

test("opening a Skill's files keeps Add Skills on a single scrollbar", async ({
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
  await findSkills(page, "acme/tools");
  await expect(page.getByText(/AI tools may run its 1 script/)).toHaveCount(2);
  await page.getByRole("button", { name: "2 files in alpha" }).press("Enter");
  await expect(
    page.getByText("scripts/collect.py", { exact: true })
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
  github.publish("acme/tools", { files: collectionFiles(several) });
  await findSkills(page, "acme/pdf-tools");
  await page.getByRole("checkbox", { name: "pdf-tools" }).check();
  const add = page.getByRole("button", { name: "Add 1 Skill" });
  await expect(add).toBeEnabled();
  const pending = gate();
  const choice = page.getByRole("checkbox", { name: "one", exact: true });
  const toast = page.getByRole("region", { name: "Notifications" });
  try {
    github.pauseResponsesUntil(pending.waiting, treeSha);
    await add.press("Enter");
    await findSkills(page, "acme/tools");
    await choice.press("Space");
    await choice.evaluate((el) => el.scrollIntoView({ block: "end" }));
    await expect(toast).toBeHidden();
  } finally {
    pending.release();
  }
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

test("the pinned Add action sits just above a completion notification", async ({
  page,
  github,
}) => {
  await page.setViewportSize({ width: 640, height: 480 });
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  github.publish("acme/tools", { files: collectionFiles(several) });
  await installSkill(page, "acme/pdf-tools", "pdf-tools");
  const toast = page.getByRole("region", { name: "Notifications" });
  await toast.hover();
  // Opening a page by keyboard leaves the pointer resting on the notification.
  await page.getByRole("button", { name: "Add Skills" }).press("Enter");
  await page.keyboard.type("acme/tools");
  await page.keyboard.press("Enter");
  await page
    .getByRole("checkbox", { name: "Select all new Skills" })
    .press("Space");
  const action = page.getByRole("button", { name: "Add 6 Skills" });
  await expect(action).toBeInViewport({ ratio: 1 });
  await expect(action).toBeEnabled();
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

test("a whole Skill row opens its page and shows where the pointer is", async ({
  page,
  github,
}) => {
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const row = await installSkill(page, "acme/pdf-tools", "pdf-tools");
  const name = row.getByRole("button", { name: "pdf-tools" });
  const resting = await name.evaluate((el) => getComputedStyle(el).color);
  const bounds = (await row.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width - 40, bounds.y + 6);
  await expect(name).not.toHaveCSS("color", resting);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByRole("article", { name: "pdf-tools" })).toBeVisible();
});

test("repository chevrons animate unless motion is reduced", async ({
  page,
  github,
}) => {
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  await installSkill(page, "acme/pdf-tools", "pdf-tools");
  const chevron = page
    .getByRole("button", { name: "acme/pdf-tools", exact: true })
    .locator("svg");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(chevron).toHaveCSS("transition-property", "transform");
  await expect(chevron).toHaveCSS("transition-duration", "0.12s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(chevron).toHaveCSS("transition-duration", "0s");
});

test("switches and Skill choices keep their size and focus with reduced motion", async ({
  page,
  github,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openSettings(page);
  if (process.platform === "win32") {
    const toggle = page.getByRole("switch", { name: "Close to tray" });
    await expectTargetSize(toggle);
    await expect(toggle).toHaveCSS("transition-duration", "0s");
    expect(
      await toggle.evaluate(
        (el) => getComputedStyle(el, "::after").transitionDuration
      )
    ).toBe("0s");
  }
  github.publish("acme/collection", {
    files: {
      "forms/SKILL.md": pdfToolsFiles["SKILL.md"],
      "slides/SKILL.md": slidesFiles["SKILL.md"],
    },
  });
  await findSkills(page, "acme/collection");
  const pdf = page.getByRole("checkbox", { name: "pdf-tools" });
  const files = page.getByRole("button", { name: "1 file in pdf-tools" });
  await page
    .getByRole("checkbox", { name: "Select all new Skills" })
    .press("Tab");
  await expectFocusRing(pdf);
  await page.keyboard.press("Tab");
  await expectFocusRing(files);
  await expectTargetSize(files);
  const folder = page.getByText("forms", { exact: true });
  await expect(folder).toBeHidden();
  const before = await files.boundingBox();
  await files.press("Enter");
  await expect(folder).toBeVisible();
  await expect(files).toBeFocused();
  expect(await files.boundingBox()).toEqual(before);
  await expect(pdf).not.toBeChecked();
  await expect(libraryRow(page, "pdf-tools")).toHaveCount(0);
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

test("folders read as part of the sentence that explains a paused AI tool", async ({
  page,
}) => {
  await page.evaluate(() => {
    const { getLibraryOverview } = window.loadout;
    Object.assign(window.loadout, {
      async getLibraryOverview() {
        const overview = await getLibraryOverview();
        Object.assign(overview.targets[0]!, {
          pause: {
            explanationParts: ["Both use ", { path: "~/skills" }, ", so wait."],
          },
        });
        return overview;
      },
    });
    window.dispatchEvent(new Event("focus"));
  });
  await openSettings(page);
  const folder = page.getByText("~/skills", { exact: true });
  await expect(folder).toBeVisible();
  const [end, start] = await folder.evaluate((element) => {
    const rest = document.createRange();
    rest.selectNodeContents(element.parentElement!);
    rest.setStartAfter(element);
    return [element.getBoundingClientRect(), rest.getBoundingClientRect()];
  });
  expect(start!.left).toBeCloseTo(end!.right, 0);
  expect(start!.top).toBeLessThan(end!.bottom);
});

// Claude Code is on, with its own Skills under these names.
async function pretendClaudeCodeHas(page: Page, names: string[]) {
  await page.evaluate((existing) => {
    const { getLibraryOverview } = window.loadout;
    Object.assign(window.loadout, {
      async getLibraryOverview() {
        const overview = await getLibraryOverview();
        Object.assign(overview.targets[0]!, { enabled: true, detected: true });
        return overview;
      },
      async findPlacementConflicts() {
        return existing.map((skillName) => ({
          kind: "unmanaged-skill",
          version: "1",
          skillName,
          target: { id: "claude-code", name: "Claude Code" },
        }));
      },
    });
    window.dispatchEvent(new Event("focus"));
  }, names);
}

async function expectSelected(answer: Locator) {
  const [chosen, system] = await answer.evaluate((element) => {
    const sample = document.createElement("span");
    sample.style.cssText =
      "forced-color-adjust: none; background: Highlight; color: HighlightText";
    element.parentElement!.append(sample);
    const colours = [element, sample].map((node) => {
      const { backgroundColor, color } = getComputedStyle(node);
      return [backgroundColor, color];
    });
    sample.remove();
    return colours;
  });
  expect(chosen).toEqual(system);
}

test("High Contrast shows every chosen answer in the user's own colours", async ({
  page,
  github,
}) => {
  github.publish("acme/slides", { files: slidesFiles });
  await installSkill(page, "acme/slides", "slides");
  await page.emulateMedia({ forcedColors: "active" });
  await expectSelected(
    page.getByRole("radiogroup", { name: "Show" }).getByText("All 1")
  );
  github.publish("acme/tools", { files: collectionFiles(["alpha"]) });
  await pretendClaudeCodeHas(page, ["alpha"]);
  await findSkills(page, "acme/tools");
  await page.getByRole("checkbox", { name: "alpha" }).check();
  await page.getByRole("checkbox", { name: "Claude Code" }).check();
  for (const answer of ["Keep it", "Replace it"]) {
    await page.getByRole("radio", { name: answer }).check({ force: true });
    await expectSelected(page.getByText(answer, { exact: true }));
  }
});

test("a page's heading is where the last page had it", async ({
  page,
  github,
}) => {
  github.publish("acme/tools", { files: collectionFiles(several) });
  await installSkill(page, "acme/tools", "one");
  const heading = page.getByRole("heading", { level: 1 });
  async function corner(name: string) {
    await expect(heading).toHaveText(name);
    const { x, y } = (await heading.boundingBox())!;
    return { x, y };
  }
  for (const [width, height] of [
    [1480, 900],
    [960, 700],
    [780, 500],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openLibrary(page);
    const place = await corner("All Skills");
    await openUpdates(page);
    expect(await corner("Updates")).toEqual(place);
    await openSettings(page);
    expect(await corner("Settings")).toEqual(place);
    // These have a button above it.
    await openSkill(page, "one");
    const below = await corner("one");
    expect(below.x).toBe(place.x);
    await openLibrary(page);
    await page.getByRole("button", { name: "Add Skills" }).click();
    expect(await corner("Add Skills")).toEqual(below);
  }
});

test("a long AI tool name leaves its Skill count on one line", async ({
  page,
  github,
}) => {
  github.publish("acme/slides", { files: slidesFiles });
  await installSkill(page, "acme/slides", "slides");
  await page.evaluate(() => {
    const { getLibraryOverview } = window.loadout;
    Object.assign(window.loadout, {
      async getLibraryOverview() {
        const overview = await getLibraryOverview();
        const tool = overview.targets.find(({ id }) => id === "antigravity")!;
        Object.assign(tool, { enabled: true, detected: true });
        const skills = Array.from({ length: 27 }, (_, index) => ({
          ...overview.skills[0]!,
          name: `slides-${index}`,
          activeTargets: [{ id: tool.id, name: tool.name, copy: "synced" }],
        }));
        return { ...overview, skills };
      },
    });
    window.dispatchEvent(new Event("focus"));
  });
  const counts = page
    .getByRole("navigation", { name: "Skills by AI tool" })
    .getByText("27", { exact: true });
  await expect(counts).toHaveCount(2);
  await openTool(page, "Google Antigravity");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Google Antigravity"
  );
  const [total, onTool] = await counts.evaluateAll((elements) =>
    elements.map((element) => element.getBoundingClientRect().height)
  );
  expect(onTool).toBe(total);
});

test("the Add footer never covers what it asks about in a short window", async ({
  page,
  github,
}) => {
  await page.setViewportSize({ width: 320, height: 276 });
  const names = Array.from(
    { length: 20 },
    (_, index) => `a-moderately-long-skill-name-${index + 10}`
  );
  github.publish("acme/tools", { files: collectionFiles(names) });
  await pretendClaudeCodeHas(page, names.slice(1));
  await findSkills(page, "acme/tools");
  const all = page.getByRole("checkbox", { name: "Select all new Skills" });
  await expectTargetSize(all.locator(".."));
  await all.check();
  await page.getByRole("checkbox", { name: "Claude Code" }).check();
  await page.getByRole("button", { name: "Keep all" }).press("Enter");
  await expect(page.locator(".add-foot")).toContainText(
    "They’ll be on in Claude Code, except 19 Skills."
  );
  const replaceAll = page.getByRole("button", { name: "Replace all" });
  await replaceAll.focus();
  await replaceAll.click({ trial: true });
  for (const name of [names[1]!, names[10]!, names[19]!])
    await page
      .getByRole("radiogroup", { name: `Claude Code’s own ${name}` })
      .getByRole("radio", { name: "Replace it" })
      .click({ trial: true, timeout: 2000 });
  await page
    .getByRole("button", { name: "Add 20 Skills" })
    .click({ trial: true });
});

test("starting an update leaves its button where it was at any width", async ({
  page,
  github,
}) => {
  const files = namedSkillFiles("writing");
  github.publish("acme/writing", { files });
  await installSkill(page, "acme/writing", "writing");
  github.publish("acme/writing", { files: { ...files, "new.md": "New" } });
  await checkForUpdates(page);
  await dismissNotifications(page);
  const inRow = page
    .getByRole("listitem", { name: "writing" })
    .getByRole("button", { name: "Update" });
  const onPage = page
    .getByRole("article", { name: "writing" })
    .getByRole("button", { name: "Update" });

  async function placesOf(button: Locator) {
    const places: Record<number, unknown> = {};
    for (let width = 320; width <= 1000; width += 40) {
      await page.setViewportSize({ width, height: 700 });
      await waitForFontsAndFrame(page);
      places[width] = await button.boundingBox();
    }
    return places;
  }
  const rowPlaces = await placesOf(inRow);
  await openLibrary(page);
  await openSkill(page, "writing");
  const pagePlaces = await placesOf(onPage);

  const pending = gate();
  github.pauseResponsesUntil(pending.waiting);
  try {
    await onPage.click();
    const bar = page.getByRole("progressbar", { name: "Updating writing" });
    await expect(bar).toBeVisible();
    expect(await placesOf(onPage)).toEqual(pagePlaces);
    await openUpdates(page);
    await expect(bar).toBeVisible();
    expect(await placesOf(inRow)).toEqual(rowPlaces);
  } finally {
    pending.release();
  }
  await expect(inRow).toBeHidden();
});

test("an empty Library fits its page and shows where focus is", async ({
  page,
}) => {
  const main = page.getByRole("main");
  const title = page.getByRole("heading", { name: "Your Library is empty" });
  await expect(title).toBeVisible();
  // Its own heading is hidden, so the visible one has the outline.
  await page.getByRole("link", { name: "Skip to main content" }).press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(title).toHaveCSS("outline-style", "solid");
  for (const [width, height] of [
    [960, 700],
    [640, 480],
    [320, 240],
  ] as const) {
    await page.setViewportSize({ width, height });
    expect(await main.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(
      0
    );
  }
});
