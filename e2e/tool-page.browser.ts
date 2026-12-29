import { expect } from "@playwright/test";
import { namedSkillFiles } from "../src/core/testing/skill-fixtures";
import { installSkill, openTool } from "./loadout-ui";
import { test } from "./renderer-fixture";

test("Add Skills stays beside the search box in any AI tool", async ({
  page,
  github,
}) => {
  github.publish("acme/tools", { files: namedSkillFiles("one") });
  await installSkill(page, "acme/tools", "one");
  const names = await page.evaluate(async () => {
    const { getLibraryOverview } = window.loadout;
    Object.assign(window.loadout, {
      async getLibraryOverview() {
        const overview = await getLibraryOverview();
        const targets = overview.targets.map((target) => ({
          ...target,
          enabled: true,
          detected: true,
        }));
        const activeTargets = targets.map(({ id, name }) => ({
          id,
          name,
          copy: "synced",
        }));
        const skills = overview.skills.map((skill) => ({
          ...skill,
          activeTargets,
        }));

        return { ...overview, targets, skills };
      },
    });
    window.dispatchEvent(new Event("focus"));
    const { targets } = await window.loadout.getLibraryOverview();

    return targets.map(({ name }) => name);
  });
  // Fonts on other systems can be wider.
  await page.addStyleTag({ content: "h1 { letter-spacing: 2px }" });
  const add = page.getByRole("button", { name: "Add Skills" });
  const search = page.locator(".search-field");

  for (const width of [960, 761, 521]) {
    await page.setViewportSize({ width, height: 700 });

    for (const name of names) {
      await openTool(page, name);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
      const [button, box] = [
        await add.boundingBox(),
        await search.boundingBox(),
      ];
      expect(button!.y, `${name} at ${width}px`).toBe(box!.y);
    }
  }
});
