import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { removePath } from "../../../core/testing/folder-files";
import {
  namedSkillFiles,
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { findSkillRow, openTool } from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import {
  chooseFilter,
  filterButton,
  findFilter,
  findShown,
} from "../testing/skill-filter";
import { answer } from "../testing/skill-page";
import { unmanagedFiles } from "../testing/tool-page";

const sandbox = useCoreSandbox();

function shownSkills() {
  return screen
    .queryAllByRole("listitem")
    .flatMap((row) => row.dataset.skill ?? []);
}

// pdf-tools is modified in Cursor, and Cursor has a Skill of its own.
async function openChangedLibrary() {
  await sandbox.enableTargets("claude-code", "cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
    "claude-code",
    "cursor",
  ]);
  await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
  await sandbox.installSkill("acme/notes", namedSkillFiles("notes"), []);
  await sandbox.seedTargetFolder("cursor", "pdf-tools", { local: "mine" });
  const unmanagedFolder = await sandbox.seedTargetFolder(
    "cursor",
    "drafts",
    unmanagedFiles
  );
  renderLoadout(sandbox.launchEngine());
  await findSkillRow("pdf-tools");

  return { user: userEvent.setup(), unmanagedFolder };
}

describe("choosing what a list of Skills shows", () => {
  it("has everything in one menu, which closes on a choice or Escape", async () => {
    const { user } = await openChangedLibrary();
    const button = filterButton();
    expect(button).toHaveAccessibleName("Show: All 3");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "Show" })).toBeNull();
    await user.click(button);
    const menu = within(screen.getByRole("list", { name: "Show" }));
    expect(
      menu
        .getAllByRole("button")
        .map((choice) => choice.textContent.replace(/\s+/g, " ").trim())
    ).toEqual([
      "All 3",
      "In use 2",
      "Not in use 1",
      "Modified 1",
      "Added outside Loadout 1",
    ]);
    expect(menu.getByRole("button", { current: true })).toHaveAccessibleName(
      "All 3"
    );
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("list", { name: "Show" })).toBeNull();
    expect(button).toHaveFocus();

    await user.click(button);
    await user.click(screen.getByRole("button", { name: "In use 2" }));
    expect(screen.queryByRole("list", { name: "Show" })).toBeNull();
    expect(button).toHaveFocus();
    expect(button).toHaveAccessibleName("Show: In use 2");
  });

  it("lists only the Skills modified outside Loadout", async () => {
    const { user } = await openChangedLibrary();
    expect(screen.queryByRole("button", { name: /^Resolve…/ })).toBeNull();
    await chooseFilter(user, "Modified 1");
    expect(shownSkills()).toEqual(["pdf-tools"]);
    expect(await findSkillRow("pdf-tools")).toHaveTextContent(
      "Modified in Cursor"
    );
    // Only Cursor's copy was modified.
    await openTool(user, "Claude Code");
    expect(await findFilter("Modified 0")).toBeDisabled();
    await openTool(user, "Cursor");
    await chooseFilter(user, "Modified 1");
    expect(shownSkills()).toEqual(["pdf-tools"]);
    expect(
      screen.getByRole("button", { name: "Resolve… pdf-tools in Cursor" })
    ).toBeVisible();
  });

  it("lists only the Skills added outside Loadout", async () => {
    const { user } = await openChangedLibrary();
    await chooseFilter(user, "Added outside Loadout 1");
    expect(shownSkills()).toEqual(["drafts"]);
    await user.type(screen.getByRole("searchbox"), "pdf");
    expect(await findFilter("Added outside Loadout 0")).toBeDisabled();
    expect(
      screen.getByRole("heading", { name: "No Skills here match “pdf”" })
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Search every Skill" })
    );
    expect(shownSkills()).toEqual(["pdf-tools"]);
    // Claude Code has none of its own.
    await openTool(user, "Claude Code");
    expect(await findFilter("Added outside Loadout 0")).toBeDisabled();
  });

  it("shows every Skill again once the last one it found has gone", async () => {
    const { user, unmanagedFolder } = await openChangedLibrary();
    await chooseFilter(user, "Added outside Loadout 1");
    await removePath(unmanagedFolder);
    await fireEvent.focus(window);
    expect(await findShown("All 3")).toBeVisible();

    await chooseFilter(user, "Modified 1");
    await user.click(
      screen.getByRole("button", { name: "Resolve… pdf-tools" })
    );
    await answer(user, "pdf-tools was modified in Cursor", "Replace it");
    expect(await findShown("All 3")).toBeVisible();
    await vi.waitFor(() =>
      expect(shownSkills()).toEqual(["notes", "pdf-tools", "slides"])
    );
  });
});
