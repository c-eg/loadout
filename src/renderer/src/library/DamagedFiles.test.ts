import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fireEvent, screen, waitFor } from "@testing-library/vue";
import { expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { pdfToolsFiles } from "../../../core/testing/skill-fixtures";
import { appShellSteps } from "../testing/app-shell";
import {
  expectToast,
  findSkillRow,
  waitForSwitch,
} from "../testing/loadout-queries";

const sandbox = useCoreSandbox();
const { openLoadout } = appShellSteps(sandbox);
const damagedChoices =
  "Your saved AI tool choices are damaged, so every AI tool is off.";

it("opens the folder of a damaged Library, and the Library once it is repaired", async () => {
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
  const path = join(sandbox.dataDir, "library.json");
  const intact = await readFile(path);
  await writeFile(path, "{");
  const engine = sandbox.launchEngine();
  const { click, show } = openLoadout({
    ...engine,
    openDataFolder: vi
      .fn<typeof engine.openDataFolder>(engine.openDataFolder)
      .mockRejectedValueOnce(new Error("no file manager is available")),
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    `Loadout couldn't open your Library: library.json is damaged. Loadout left it unchanged in ${sandbox.dataDir}.`
  );
  const failed =
    "Loadout couldn't open your Library's folder: no file manager is available";
  await click("Open folder");
  await expectToast(failed);
  await click("Open folder");
  await waitFor(() => expect(sandbox.openedFolders).toEqual([sandbox.dataDir]));
  await show("Settings");
  await click("Open folder");
  await waitFor(() => expect(sandbox.openedFolders).toHaveLength(2));
  await show("Library");
  await waitFor(() => expect(screen.queryByText(failed)).toBeNull());

  // Coming back reads the Library again, which takes the button away.
  await click("Open folder");
  await fireEvent.focus(window);
  await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
  await screen.findByRole("alert");
  await writeFile(path, intact);
  await fireEvent.focus(window);
  expect(await findSkillRow("pdf-tools")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Open folder" })).toBeNull();
});

it("says why every AI tool is off until the user chooses again", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
  await writeFile(join(sandbox.dataDir, "targets.json"), "{");
  const { show, click } = openLoadout();
  await expectToast(damagedChoices);
  await show("Settings");
  const cursor = "Manage Skills for Cursor";
  await waitForSwitch(cursor, "off");
  await fireEvent.click(screen.getByRole("switch", { name: cursor }));
  await waitForSwitch(cursor, "on");
  await waitFor(() => expect(screen.queryByText(damagedChoices)).toBeNull());
  await click("Library");
  expect(await findSkillRow("pdf-tools")).toBeVisible();
});

it("clears the warning after saving a choice even if the Library can't reload", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
  await writeFile(join(sandbox.dataDir, "targets.json"), "{");
  const engine = sandbox.launchEngine();
  const getLibraryOverview = vi.fn<typeof engine.getLibraryOverview>(
    engine.getLibraryOverview
  );
  const { show, click } = openLoadout({ ...engine, getLibraryOverview });
  await expectToast(damagedChoices);
  await show("Settings");
  const cursor = "Manage Skills for Cursor";
  await waitForSwitch(cursor, "off");
  getLibraryOverview.mockRejectedValueOnce(new Error("read failed"));
  await fireEvent.click(screen.getByRole("switch", { name: cursor }));
  expect(await screen.findByRole("alert")).toHaveTextContent("read failed");
  expect(screen.queryByText(damagedChoices)).toBeNull();
  await click("Try again");
  await waitForSwitch(cursor, "on");
});
