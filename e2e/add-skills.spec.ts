import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { filesIn } from "../src/core/testing/folder-files";
import { gate } from "../src/core/testing/gate";
import {
  collectionFiles,
  pdfToolsFiles,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import {
  findSkills,
  libraryRow,
  openLibrary,
  regainFocus,
  setTargetEnabled,
} from "./loadout-ui";
import {
  useElectronFixture,
  setPageZoom,
  expectFits,
} from "./electron-fixture";

const fixture = useElectronFixture();
const { launchNarrowWindowWithSkillSource } = fixture;

async function selectCollection(
  names: string[],
  existing: string[] = [],
  tools: string[] = ["Claude Code"]
) {
  fixture.github.publish("acme/examples", { files: collectionFiles(names) });
  const app = await launchNarrowWindowWithSkillSource();

  for (const name of existing) {
    const folder = join(fixture.homeDir, ".claude", "skills", name);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "SKILL.md"), "original");
  }

  const page = await app.firstWindow();

  for (const tool of tools) {
    await setTargetEnabled(page, tool, true);
  }

  await findSkills(page, "acme/examples");
  const all = page.getByRole("checkbox", { name: "Select all new Skills" });
  await all.press("Space");

  for (const name of tools) {
    await page.getByRole("checkbox", { name, exact: true }).check();
  }

  return { app, page, all };
}

function ownVersion(page: Page, name: string, tool = "Claude Code") {
  return page.getByRole("radiogroup", {
    name: `${tool}’s own ${name}`,
    exact: true,
  });
}

test("keeps the pinned action steady and asks about a folder that appears late", async () => {
  const names = Array.from({ length: 24 }, (_, i) => "sample-" + (10 + i));
  const { page } = await selectCollection(names);
  const confirm = page.getByRole("button", { name: "Add 24 Skills" });
  await expect(confirm).toBeEnabled();
  const row = page.getByRole("checkbox", { name: "sample-22" });
  await row.scrollIntoViewIfNeeded();
  await row.focus();
  // Inspect the very next paint. Waiting for a locator to settle would miss
  // a flash of the loading state or a temporary shift in the pinned footer.
  const frames = await row.evaluate(async (choice) => {
    if (!(choice instanceof HTMLInputElement)) {
      throw new Error("Missing Skill checkbox");
    }

    const action = document.querySelector(".add-foot > button")!;
    const samples = [];

    for (let i = 0; i < 12; i++) {
      choice.click();
      await new Promise(requestAnimationFrame);
      samples.push({
        row: choice.getBoundingClientRect().top,
        button: action.getBoundingClientRect().top,
        text: action.textContent?.trim(),
      });
    }

    return samples;
  });

  for (const [index, frame] of frames.entries()) {
    expect(frame).toEqual({
      ...frames[0],
      text: index % 2 ? "Add 24 Skills" : "Add 23 Skills",
    });
  }

  await expect(row).toBeFocused();
  const folder = join(fixture.homeDir, ".claude", "skills", "sample-22");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "SKILL.md"), "original");
  await confirm.click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("The folders in your AI tools changed.");
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(confirm).toBeDisabled();
  await expect(
    ownVersion(page, "sample-22").getByRole("radio", { checked: true })
  ).toHaveCount(0);
  expect(await filesIn(folder)).toEqual({ "SKILL.md": "original" });
});

test("a press on Add or Replace all can't cover a folder found in the meantime", async () => {
  const names = Array.from({ length: 5 }, (_, i) => "sample-" + (10 + i));
  const { page } = await selectCollection(names, names.slice(0, 3));

  async function appearDuringPress(button: Locator, name: string) {
    await button.hover();
    await page.mouse.down();

    try {
      const folder = join(fixture.homeDir, ".claude", "skills", name);
      await mkdir(folder);
      await writeFile(join(folder, "SKILL.md"), "late");
      await regainFocus(page);
      await expect(ownVersion(page, name)).toBeVisible();
    } finally {
      await page.mouse.up();
    }
  }

  const replaceAll = page.getByRole("button", { name: "Replace all" });
  await appearDuringPress(replaceAll, "sample-13");
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  await replaceAll.click();
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(4);
  const confirm = page.getByRole("button", {
    name: "Add 5 Skills and replace 4 folders",
  });
  await appearDuringPress(confirm, "sample-14");
  await expect(confirm).toBeDisabled();
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(4);
  await page.getByRole("button", { name: "All Skills" }).first().click();
  await expect(
    page.getByRole("heading", { name: "Your Library is empty" })
  ).toBeVisible();
});

async function expectVisibleFocus(choice: Locator) {
  await expect(choice).toBeFocused();
  // A control behind the sticky footer still counts as being in the viewport.
  expect(
    await choice.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();

      return el.contains(
        document.elementFromPoint(x + width / 2, y + height / 2)
      );
    })
  ).toBe(true);
}

async function tabToVisibleControl(choice: Locator) {
  await choice.page().keyboard.press("Tab");
  await expectVisibleFocus(choice);
}

test("keeps every folder question reachable by keyboard in a small window and at high zoom", async () => {
  const tools = [
    ["Claude Code", ".claude"],
    ["OpenAI Codex", ".agents"],
    ["Cursor", ".cursor"],
    ["GitHub Copilot", ".copilot"],
  ] as const;
  await mkdir(join(fixture.homeDir, ".codex"), { recursive: true });

  for (const [, root] of tools.slice(1)) {
    const folder = join(fixture.homeDir, root, "skills", "notes");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "SKILL.md"), "original");
  }

  const { app, page } = await selectCollection(
    ["notes", "other"],
    ["notes"],
    tools.map(([name]) => name)
  );
  await expect(page.getByText("4 folders already exist.")).toBeVisible();

  for (const zoom of [1, 2.5]) {
    await setPageZoom(app, page, zoom);
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(zoom);
    await page.getByRole("button", { name: "1 file in notes" }).focus();

    for (const [name] of tools) {
      const group = ownVersion(page, "notes", name);
      const [keep, replace] = await group.getByRole("radio").all();
      await page.keyboard.press("Tab");
      await expect(zoom === 1 ? keep! : replace!).toBeFocused();

      if (zoom === 1) {
        await page.keyboard.press("ArrowRight");
      }

      await expect(replace!).toBeChecked();
      await expectVisibleFocus(replace!);
    }
  }

  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("checkbox", { name: "Select all AI tools" })
  ).toBeFocused();
});

test("answers for a long list of existing folders by keyboard in a small window", async () => {
  test.slow();
  const names = Array.from(
    { length: 39 },
    (_, i) => "example-" + String(i).padStart(2, "0")
  );
  const { app, page } = await selectCollection(names, names);
  const main = page.getByRole("main");
  const waiting = page.getByRole("button", { name: "Add 39 Skills" });
  await expect(waiting).toBeDisabled();
  await expect(
    page.getByText("First choose what happens to 39 existing folders.")
  ).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Replace all" }).press("Enter");
  const replace = page.getByRole("button", {
    name: "Add 39 Skills and replace 39 folders",
  });
  await expect(replace).toBeEnabled();
  const middle = ownVersion(page, "example-19");
  await middle.scrollIntoViewIfNeeded();
  await expect(replace).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByText("39 existing folders will be deleted for good.")
  ).toBeInViewport({ ratio: 1 });
  await replace.click({ trial: true });

  await setPageZoom(app, page, 2);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(320);
  await middle.getByRole("radio", { name: "Keep it" }).check();
  const partial = page.getByRole("button", {
    name: "Add 39 Skills and replace 38 folders",
  });
  await expect(partial).toBeEnabled();
  await page.getByRole("checkbox", { name: "example-37" }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(
    ownVersion(page, "example-37").getByRole("radio", { name: "Replace it" })
  ).toBeFocused();
  await tabToVisibleControl(page.getByRole("checkbox", { name: "example-38" }));
  await setPageZoom(app, page, 5);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(128);
  await partial.scrollIntoViewIfNeeded();
  expect((await partial.boundingBox())!.height).toBeLessThanOrEqual(
    (await main.boundingBox())!.height
  );
  await expect(partial).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Keep all" }).press("Enter");
  await expect(waiting).toBeEnabled();
  await page.getByRole("button", { name: "All Skills" }).first().press("Enter");
  await expect(
    page.getByRole("heading", { name: "Your Library is empty" })
  ).toBeVisible();
  expect(
    await filesIn(join(fixture.homeDir, ".claude", "skills", "example-19"))
  ).toEqual({ "SKILL.md": "original" });
});

test("chooses between folders with the same Skill by keyboard at 200% zoom, then recovers from a failure", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  const local = join(fixture.homeDir, ".claude", "skills", "pdf-tools");
  fixture.github.publish("acme/collection", {
    files: {
      "beta/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
      "stable/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
      "stable/pdf-tools/reference/forms.md":
        pdfToolsFiles["reference/forms.md"],
      "slides/SKILL.md": slidesFiles["SKILL.md"],
    },
  });
  await setTargetEnabled(page, "Claude Code", true);
  await openLibrary(page);
  await setPageZoom(app, page, 2);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(320);
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
  await page.getByRole("button", { name: "Add Skills" }).press("Enter");
  const input = page.getByRole("textbox", { name: "GitHub repository" });
  await expect(input).toBeFocused();
  await page.keyboard.type("acme/collection");
  await page.keyboard.press("Enter");
  const all = page.getByRole("checkbox", { name: "Select all new Skills" });
  await expect(all).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(all).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("checkbox", { name: "pdf-tools" })).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "1 file in pdf-tools" })
  ).toBeFocused();
  const folders = page.getByRole("radiogroup", {
    name: "Folder for pdf-tools",
  });
  const beta = folders.getByRole("radio", { name: "beta/pdf-tools" });
  const stable = folders.getByRole("radio", { name: "stable/pdf-tools" });
  await expect(folders.getByRole("radio", { checked: true })).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(beta).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(stable).toBeFocused();
  await expect(stable).toBeChecked();
  await expect(stable).toHaveCSS("outline-style", "solid");
  await expect(
    page.getByRole("button", { name: "2 files in pdf-tools" })
  ).toBeVisible();
  await expectFits(page, "Add Skills in forced colours");

  for (const control of await page
    .getByRole("main")
    .locator("label:has(input), button")
    .filter({ visible: true })
    .all()) {
    const bounds = (await control.boundingBox())!;
    expect(bounds.width).toBeGreaterThanOrEqual(24);
    expect(bounds.height).toBeGreaterThanOrEqual(24);
  }

  const tool = page.getByRole("checkbox", { name: "Claude Code" });
  await tool.press("Space");
  const confirm = page.getByRole("button", { name: "Add 1 Skill" });
  await expect(confirm).toBeEnabled();
  const responses = gate();
  fixture.github.pauseResponsesUntil(responses.waiting);

  try {
    await confirm.press("Enter");
    await expect(
      page.getByRole("progressbar", { name: "Files downloaded for pdf-tools" })
    ).toBeInViewport();
    await expect(
      page.getByRole("heading", { level: 1, name: "All Skills" })
    ).toBeFocused();
    // Appears after the final check, so only the installation can find it.
    await mkdir(local, { recursive: true });
    await writeFile(join(local, "notes.md"), "Local notes");
  } finally {
    responses.release();
  }

  await expect(page.getByRole("alert")).toContainText(
    "already has a folder named pdf-tools"
  );
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Try again: pdf-tools" })
    .press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: "Add Skills" })
  ).toBeFocused();
  await expect(stable).toBeChecked();
  await expect(tool).toBeChecked();
  await tool.press("Space");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(confirm).toHaveAccessibleDescription(
    "It goes in your Library only."
  );
  await confirm.press("Enter");
  await expect(libraryRow(page, "pdf-tools")).toBeVisible();
  expect(await filesIn(local)).toEqual({ "notes.md": "Local notes" });
});
