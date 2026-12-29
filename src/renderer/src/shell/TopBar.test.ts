import { fireEvent, screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { pdfToolsFiles } from "../../../core/testing/skill-fixtures";
import {
  findSideItem,
  findSkillRow,
  openSkill,
  openTool,
  tab,
} from "../testing/loadout-queries";
import { installWithMixedDrift } from "../testing/mixed-drift";
import { appShellSteps } from "../testing/app-shell";

const sandbox = useCoreSandbox();
const { publishPdfToolsUpdate, installWithModifiedCursorCopy, openLoadout } =
  appShellSteps(sandbox);

const crispOutline = {
  "aria-hidden": "true",
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "1.75",
};

function iconStyle(icon: Element) {
  return Object.fromEntries(
    Object.keys(crispOutline).map((name) => [name, icon.getAttribute(name)])
  );
}

function menuIsOpen() {
  return screen.queryByRole("list", { name: "Screens" }) !== null;
}

describe("what needs attention", () => {
  it("counts the new versions on Updates, but not edits or in the top bar", async () => {
    await installWithModifiedCursorCopy();
    const { show, click } = openLoadout();
    await findSkillRow("pdf-tools");
    const updates = await findSideItem("Updates");
    expect(updates).not.toHaveAccessibleDescription();
    publishPdfToolsUpdate();
    await show("Updates");
    await click("Check now");
    await vi.waitFor(() =>
      expect(updates).toHaveAccessibleDescription("1 Skill has a new version")
    );
    expect(updates).toHaveTextContent(/^Updates\s*1$/);
    expect(tab("Library")).not.toHaveAccessibleDescription();
    expect(tab("Settings")).not.toHaveAccessibleDescription();
  });

  it("marks Settings while an AI tool is paused, from whichever screen is open", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const clashing = sandbox.launchEngineWithOpenCodeClash("claude-code");
    let clash = false;
    openLoadout({
      ...engine,
      getLibraryOverview: () =>
        (clash ? clashing : engine).getLibraryOverview(),
    });
    await findSkillRow("pdf-tools");
    expect(tab("Settings")).not.toHaveAccessibleDescription();
    clash = true;
    await fireEvent.focus(window);
    await vi.waitFor(() =>
      expect(tab("Settings")).toHaveAccessibleDescription(
        "An AI tool is paused"
      )
    );
    expect(tab("Library")).not.toHaveAccessibleDescription();
    clash = false;
    await fireEvent.focus(window);
    await vi.waitFor(() =>
      expect(tab("Settings")).not.toHaveAccessibleDescription()
    );
  });
});

it("draws every icon as a Crisp Outline", async () => {
  await installWithMixedDrift(sandbox);
  publishPdfToolsUpdate();
  const { user, show, click } = openLoadout();
  await show("Updates");
  await click("Check now");
  await screen.findByRole("button", { name: "Update… pdf-tools" });
  await show("Settings");
  await show("Library");
  await openTool(user, "All Skills");
  await openSkill(user, "pdf-tools");
  const icons = [...document.querySelectorAll("svg")];
  expect(icons.length).toBeGreaterThan(10);

  for (const icon of icons) {
    expect(iconStyle(icon)).toEqual(crispOutline);
  }
});

describe("menu for a narrow top bar", () => {
  it("lists every screen with what needs attention and switches to the chosen one", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const { user } = openLoadout(
      sandbox.launchEngineWithOpenCodeClash("claude-code")
    );
    await findSkillRow("pdf-tools");
    const menuButton = tab("Menu");
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
    expect(menuButton).toHaveAccessibleDescription("Needs attention");
    await user.click(menuButton);
    expect(menuButton).toHaveAttribute("aria-expanded", "true");
    const menu = within(screen.getByRole("list", { name: "Screens" }));
    expect(menu.getAllByRole("button")).toHaveLength(2);
    const library = menu.getByRole("button", { name: "Library" });
    expect(library).toHaveAttribute("aria-current", "page");
    expect(library).not.toHaveAccessibleDescription();
    const settings = menu.getByRole("button", { name: "Settings" });
    expect(settings).toHaveAccessibleDescription("An AI tool is paused");
    await user.click(settings);
    expect(menuIsOpen()).toBe(false);
    expect(
      screen.getByRole("heading", { level: 1, name: "Settings" })
    ).toHaveFocus();
  });

  it("focuses the active heading even when choosing the current screen again", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const { user } = openLoadout();
    await findSkillRow("pdf-tools");

    for (const name of ["Settings", "Library", "Library"]) {
      await user.click(tab("Menu"));
      const menu = screen.getByRole("list", { name: "Screens" });
      within(menu).getByRole("button", { name }).focus();
      await user.keyboard("{Enter}");
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: name === "Library" ? "All Skills" : name,
        })
      ).toHaveFocus();
    }
  });

  it("closes on Escape or a click elsewhere, returning focus to its button", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const { user } = openLoadout();
    await findSkillRow("pdf-tools");
    const menuButton = tab("Menu");
    await user.click(menuButton);
    await user.keyboard("{Escape}");
    expect(menuIsOpen()).toBe(false);
    expect(menuButton).toHaveFocus();
    await user.click(menuButton);
    await user.click(screen.getByRole("heading", { level: 1 }));
    expect(menuIsOpen()).toBe(false);
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
    await vi.waitFor(() => expect(menuButton).toHaveFocus());
  });

  it("closes when focus moves on, leaving it where the user put it", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const { user } = openLoadout();
    await findSkillRow("pdf-tools");
    await user.click(tab("Menu"));
    const menu = screen.getByRole("list", { name: "Screens" });
    await user.tab();
    expect(within(menu).getByRole("button", { name: "Library" })).toHaveFocus();
    await user.tab();
    expect(menu).toBeVisible();
    await user.tab();
    expect(menuIsOpen()).toBe(false);
    const movedTo = document.activeElement;
    expect(movedTo).not.toBe(document.body);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(movedTo);
  });
});
