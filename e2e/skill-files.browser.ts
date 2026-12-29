import { expect, type Page } from "@playwright/test";
import type { FakeGitHub } from "../src/core/testing/fake-github";
import { pdfToolsFiles } from "../src/core/testing/skill-fixtures";
import { expectFocusRing } from "./layout";
import { findSkills } from "./loadout-ui";
import { test } from "./renderer-fixture";

const longName = "convert-manuscript-to-print-ready-pdf.py";

async function openFiles(page: Page, github: FakeGitHub, paths: string[]) {
  const added = Object.fromEntries(paths.map((path) => [path, "# example"]));
  github.publish("acme/pdf-tools", {
    files: { "SKILL.md": pdfToolsFiles["SKILL.md"], ...added },
  });
  await findSkills(page, "acme/pdf-tools");
  await page.getByRole("button", { name: /files in pdf-tools/ }).click();

  return page.getByRole("list", { name: "Files" });
}

test("file names stay readable and script labels line up at any width", async ({
  page,
  github,
}) => {
  const files = await openFiles(page, github, [
    "run.sh",
    `scripts/build/print/paper/${longName}`,
  ]);

  // Either side of each change in layout. 128 CSS pixels is the smallest
  // window at 500% zoom.
  for (const width of [960, 901, 640, 360, 320, 301, 300, 200, 128]) {
    await page.setViewportSize({ width, height: 700 });
    const at = `${width} pixels wide`;
    const { spilling, narrowest, labels } = await files.evaluate((list) => {
      const box = list.getBoundingClientRect();

      function boxes(selector: string) {
        return [...list.querySelectorAll(selector)].map((el) =>
          el.getBoundingClientRect()
        );
      }

      return {
        spilling: boxes("li, code, span").filter(
          ({ left, right }) => left < box.left || right > box.right + 0.5
        ).length,
        narrowest: Math.min(...boxes("code").map((name) => name.width)),
        labels: boxes("span").map(({ right, height }) => ({ right, height })),
      };
    });
    expect(spilling, at).toBe(0);
    expect(narrowest, at).toBeGreaterThan(30);
    expect(labels, at).toHaveLength(2);
    expect(labels[0]!.right, at).toBeCloseTo(labels[1]!.right, 0);
    // "Script" stays on one line.
    expect(labels[1]!.height, at).toBeCloseTo(labels[0]!.height, 0);
    expect(labels[0]!.height, at).toBeLessThan(30);
  }
});

test("a Skill with 12 files shows all of them, and a long list scrolls by keyboard", async ({
  page,
  github,
}) => {
  const folders = Array.from({ length: 10 }, (_, index) => `part-${index}`);
  const files = await openFiles(page, github, [
    ...folders.map((folder) => `${folder}/notes.md`),
    `scripts/${longName}`,
  ]);

  function hidden() {
    return files.evaluate((list) => list.scrollHeight - list.clientHeight);
  }

  for (const width of [960, 901, 640, 320]) {
    await page.setViewportSize({ width, height: 700 });
    expect(await hidden(), `${width} pixels wide`).toBe(0);
  }

  await page.setViewportSize({ width: 960, height: 700 });
  await openFiles(
    page,
    github,
    Array.from({ length: 40 }, (_, index) => `notes-${index}.md`)
  );
  expect(await hidden()).toBeGreaterThan(0);
  await page.keyboard.press("Tab");
  await expectFocusRing(files);

  // The last one is 640 × 480 at 500% zoom.
  for (const [width, height] of [
    [960, 700],
    [640, 480],
    [320, 240],
    [128, 96],
  ] as const) {
    await page.setViewportSize({ width, height });
    await files.evaluate((list) => {
      list.blur();
      list.scrollTop = 0;
      list.focus();
    });
    await expect(files.getByText("SKILL.md")).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("End");
    const last = files.getByText("notes-9.md");
    await expect(last).toBeInViewport({ ratio: 1 });
    // The pinned footer doesn't cover it either.
    const uncovered = await last.evaluate((el) => {
      const { left, bottom } = el.getBoundingClientRect();

      return document.elementFromPoint(left + 1, bottom - 1) === el;
    });
    expect(uncovered, `${width} × ${height}`).toBe(true);
  }
});

test("High Contrast keeps an outline around each script label", async ({
  page,
  github,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  const files = await openFiles(page, github, ["run.sh"]);
  const label = files.getByText("Script", { exact: true });
  const { border, text, width } = await label.evaluate((el) => {
    const style = getComputedStyle(el);

    return {
      border: style.borderTopColor,
      text: style.color,
      width: style.borderTopWidth,
    };
  });
  expect(border).toBe(text);
  expect(width).toBe("1px");
});
