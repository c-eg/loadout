import { expect, type Locator } from "@playwright/test";
import {
  namedSkillFiles,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { checkForUpdates, installSkill, openTool } from "./loadout-ui";
import { test } from "./renderer-fixture";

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

// Selecting a place colours its count, so each is measured from the other.
async function countIn(place: Locator) {
  await expect(place).not.toHaveAttribute("aria-current");
  return place.getByText("1", { exact: true }).evaluate((count) => {
    const box = count.getBoundingClientRect();
    const row = count.closest("button")!.getBoundingClientRect();
    const style = getComputedStyle(count);
    return {
      top: box.top - row.top,
      right: row.right - box.right,
      width: box.width,
      height: box.height,
      background: style.backgroundColor,
      color: style.color,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
    };
  });
}

test("the number of updates lines up with the other counts, with a dot by its label", async ({
  page,
  github,
}) => {
  const files = namedSkillFiles("writing");
  github.publish("acme/writing", { files });
  await installSkill(page, "acme/writing", "writing");
  const side = page.getByRole("navigation", { name: "Skills by AI tool" });
  const allSkills = side.getByRole("button", { name: /^All Skills/ });
  const updates = side.getByRole("button", { name: /^Updates/ });
  const dot = updates.locator(".nav-attention-dot");
  await expect(updates).toHaveText("Updates");
  await expect(dot).toBeHidden();

  github.publish("acme/writing", { files: { ...files, "new.md": "New" } });
  await checkForUpdates(page);
  const skillCount = await countIn(allSkills);
  await allSkills.click();
  expect(await countIn(updates)).toEqual(skillCount);

  const label = (await updates.getByText("Updates").boundingBox())!;
  const mark = (await dot.boundingBox())!;
  const gap = mark.x - (label.x + label.width);
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThan(12);
  const middle = label.y + label.height / 2;
  expect(Math.abs(mark.y + mark.height / 2 - middle)).toBeLessThan(1);
});
