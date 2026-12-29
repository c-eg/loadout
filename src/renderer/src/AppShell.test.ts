import { setImmediate } from "node:timers/promises";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { Destination } from "../../shared/loadout-bridge";
import { useCoreSandbox } from "../../core/testing/core-sandbox";
import { pdfToolsFiles, slidesFiles } from "../../core/testing/skill-fixtures";
import { observeAnnouncements } from "./testing/announcements";
import { holdResponses } from "./testing/hold-responses";
import {
  findSideItem,
  findSkillRow,
  findSkills,
  openSkill,
  openTool,
  tab,
  waitForSwitch,
} from "./testing/loadout-queries";
import { renderLoadout } from "./testing/render-loadout";
import { findSetup } from "./testing/setup-page";
import { appShellSteps, controlFrames } from "./testing/app-shell";

const sandbox = useCoreSandbox();
const { installWithModifiedCursorCopy, openLoadout } = appShellSteps(sandbox);

afterEach(() => {
  vi.useRealTimers();
});

function findTitle(name: string) {
  return screen.findByRole("heading", { level: 1, name });
}

async function navigateAndSettle(
  navigate: ReturnType<typeof renderLoadout>["navigate"],
  destination: Destination
) {
  navigate(destination);
  await setImmediate();
}

async function receiveConfirmationWhileAway() {
  await installWithModifiedCursorCopy();
  const engine = sandbox.launchEngine();
  const { hold, held } = holdResponses();
  const { user, show } = openLoadout({
    ...engine,
    setSkillActiveInTarget: (change) =>
      hold(() => engine.setSkillActiveInTarget(change)),
  });
  await openTool(user, "Cursor");
  const trigger = await screen.findByRole("switch", {
    name: "pdf-tools in Cursor",
  });
  await user.click(trigger);
  await show("Settings");
  const question = held[0]!;
  question.answer();
  await question.answered;
  await setImmediate();

  return { user, show, trigger, finishSave: () => held[1]!.answer() };
}

describe("switching screens", () => {
  it("keeps search focused when the tray reopens the current Library", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const { navigate } = renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    await userEvent.setup().type(search, "forms");
    navigate("library");
    await setImmediate();
    expect(search).toHaveFocus();
  });

  it("delivers independent preference saves once after a dialog closes", async () => {
    await sandbox.installSkill("acme/documents", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const { held, hold } = holdResponses();
    const { user, show } = openLoadout({
      ...engine,
      setAppearance: (choice) => hold(() => engine.setAppearance(choice)),
      setUpdateSettings: (next) => hold(() => engine.setUpdateSettings(next)),
    });
    await show("Settings");
    await user.click(await screen.findByRole("radio", { name: "Dark" }));
    await user.click(await screen.findByRole("radio", { name: "Install it" }));
    await show("Library");
    const page = await openSkill(user, "pdf-tools");
    const trigger = within(page).getByRole("button", {
      name: /^Remove from Library/,
    });
    await user.click(trigger);
    const dialog = await screen.findByRole("alertdialog");
    const messages = observeAnnouncements();

    for (const { answer, answered } of held) {
      answer();
      await answered;
    }

    await setImmediate();
    expect(messages).toEqual([]);
    const nextFrame = controlFrames();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await nextFrame();
    expect(messages).toEqual([]);
    await nextFrame();
    expect(messages).toEqual([
      "Theme saved. Dark.",
      "Saved. Loadout installs new versions.",
    ]);
    await user.click(trigger);
    await user.keyboard("{Escape}");
    await nextFrame();
    await nextFrame();
    expect(messages).toHaveLength(2);
  });

  it("announces saved AI tool and Skill switches without notifications", async () => {
    await sandbox.installAiTool("cursor");
    await sandbox.installSkill("acme/documents", pdfToolsFiles, []);
    const { user, show } = openLoadout();
    await show("Settings");
    const manage = await screen.findByRole("switch", {
      name: "Manage Skills for Cursor",
    });
    const messages = observeAnnouncements();
    await user.click(manage);
    await waitForSwitch("Manage Skills for Cursor", "on");
    await show("Library");
    await openSkill(user, "pdf-tools");

    for (const state of ["on", "off"] as const) {
      await user.click(await screen.findByRole("switch", { name: "Cursor" }));
      await waitForSwitch("Cursor", state);
    }

    await show("Settings");
    await user.click(manage);
    await waitForSwitch("Manage Skills for Cursor", "off");
    expect(messages).toEqual([
      "Loadout started managing Skills for Cursor.",
      "pdf-tools on in Cursor.",
      "pdf-tools off in Cursor.",
      "Loadout stopped managing Skills for Cursor.",
    ]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("skips the top bar from the first Tab stop while the Library loads", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const { hold, held } = holdResponses();
    const { user } = openLoadout({
      ...engine,
      getLibraryOverview: () => hold(engine.getLibraryOverview),
    });
    await user.tab();
    expect(
      screen.getByRole("link", { name: "Skip to main content" })
    ).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("main")).toHaveFocus();
    held[0]!.answer();
    await findSkillRow("pdf-tools");
    expect(screen.getByRole("main")).toHaveFocus();
    await user.tab({ shift: true });
    await user.click(
      screen.getByRole("link", { name: "Skip to main content" })
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("titles the window after what's on screen, including unfinished work", async () => {
    await installWithModifiedCursorCopy();
    const { user, show, click } = openLoadout();
    expect(document.title).toBe("Library — Loadout");
    await openTool(user, "Cursor");
    expect(document.title).toBe("Cursor — Loadout");
    await openSkill(user, "pdf-tools");
    expect(document.title).toBe("pdf-tools — Loadout");
    await show("Settings");
    expect(document.title).toBe("Settings — Loadout");
    await show("Library");
    expect(document.title).toBe("pdf-tools — Loadout");
    await show("Updates");
    expect(document.title).toBe("Updates — Loadout");
    await click("Loadout");
    await click("Add Skills");
    expect(document.title).toBe("Add Skills — Loadout");
  });

  it("focuses a delayed confirmation only when its screen is shown again", async () => {
    const { user, show, trigger } = await receiveConfirmationWhileAway();
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(tab("Settings")).toHaveFocus();
    await user.tab({ shift: true });
    expect(tab("Library")).toHaveFocus();
    await user.keyboard("{Escape}");
    await show("Library");
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toBeInstanceOf(HTMLDialogElement);
    expect(dialog).toHaveAttribute("open");
    expect(
      within(dialog).getByRole("button", { name: "Cancel" })
    ).toHaveFocus();
    // Programmatic navigation can still hide a screen with a pending choice.
    await fireEvent.click(tab("Settings"));
    expect(dialog).not.toHaveAttribute("open");
    expect(document.querySelector("dialog[open]")).toBeNull();
    await show("Library");
    const reopened = await screen.findByRole("alertdialog");
    expect(reopened).toHaveAttribute("open");
    expect(
      within(reopened).getByRole("button", { name: "Cancel" })
    ).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(reopened).not.toHaveAttribute("open");
    expect(trigger).toHaveFocus();
  });

  it.each([false, true])(
    "restores the original switch after confirming on return unless focus moved during the save (moved: %s)",
    async (moved) => {
      const { user, show, trigger, finishSave } =
        await receiveConfirmationWhileAway();
      await show("Library");
      const dialog = await screen.findByRole("alertdialog");
      await user.click(
        within(dialog).getByRole("button", { name: "Delete and turn off" })
      );

      if (moved) {
        tab("Settings").focus();
      }

      finishSave();
      await waitForSwitch("pdf-tools in Cursor", "off");
      expect(moved ? tab("Settings") : trigger).toHaveFocus();
    }
  );

  it("moves on from a question whose switch is on a page the user has left", async () => {
    await installWithModifiedCursorCopy();
    const engine = sandbox.launchEngine();
    const { hold, held } = holdResponses();
    const { user } = openLoadout({
      ...engine,
      setSkillActiveInTarget: (change) =>
        hold(() => engine.setSkillActiveInTarget(change)),
    });
    await openTool(user, "Cursor");
    await user.click(
      await screen.findByRole("switch", { name: "pdf-tools in Cursor" })
    );
    const page = await openSkill(user, "pdf-tools");
    // jsdom lays nothing out, so say what a hidden page would.
    Object.defineProperty(HTMLElement.prototype, "checkVisibility", {
      configurable: true,
      value(this: HTMLElement) {
        return !this.closest('[style*="display: none"]');
      },
    });
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLElement.prototype, "checkVisibility");
    });
    held[0]!.answer();
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");
    await vi.waitFor(() =>
      expect(within(page).getByRole("heading", { level: 1 })).toHaveFocus()
    );
  });

  it("doesn't let a question on another screen hold up this one", async () => {
    const { user, show, trigger } = await receiveConfirmationWhileAway();
    const cursor = screen.getByRole("switch", {
      name: "Manage Skills for Cursor",
    });
    await user.click(cursor);
    const dialog = await screen.findByRole("alertdialog", {
      name: "Stop managing Cursor?",
    });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(cursor).toHaveFocus());
    // The first question is still where the user left it.
    await show("Library");
    expect(
      await screen.findByRole("alertdialog", {
        name: "Turn off pdf-tools in Cursor?",
      })
    ).toBeVisible();
    await user.keyboard("{Escape}");
    await vi.waitFor(() => expect(trigger).toHaveFocus());
  });

  it("keeps a question through a change made on another screen, unless that settles it", async () => {
    await sandbox.installAiTool("claude-code");
    const { user, show } = await receiveConfirmationWhileAway();

    async function settings(name: string) {
      return user.click(
        screen.getByRole("switch", { name: `Manage Skills for ${name}` })
      );
    }

    await settings("Claude Code");
    await waitForSwitch("Manage Skills for Claude Code", "on");
    await show("Library");
    const question = { name: "Turn off pdf-tools in Cursor?" };
    expect(await screen.findByRole("alertdialog", question)).toBeVisible();
    await fireEvent.click(tab("Settings"));

    await settings("Cursor");
    await user.click(
      await screen.findByRole("button", { name: /^Leave it in Cursor/ })
    );
    await waitForSwitch("Manage Skills for Cursor", "off");
    await show("Library");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("goes back to every Skill from the Loadout brand", async () => {
    await installWithModifiedCursorCopy();
    const { user, show } = openLoadout();
    await openTool(user, "Cursor");
    await openSkill(user, "pdf-tools");
    await show("Settings");
    const brand = screen.getByRole("button", { name: "Loadout" });
    expect(brand).toHaveAccessibleDescription("Go to Library");
    await user.click(brand);
    expect(tab("Library")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "All Skills"
    );
  });

  it("keeps each screen as the user left it", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    const { user, show } = openLoadout();
    await openTool(user, "Cursor");
    await user.type(screen.getByRole("searchbox"), "forms");
    await show("Settings");
    await show("Library");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Cursor"
    );
    expect(screen.getByRole("searchbox")).toHaveValue("forms");

    await findSkills(user, "acme/slides");
    await user.click(await screen.findByRole("checkbox", { name: "slides" }));
    await show("Settings");
    await show("Library");
    expect(
      screen.getByRole("textbox", { name: "GitHub repository" })
    ).toHaveValue("acme/slides");
    expect(screen.getByRole("checkbox", { name: "slides" })).toBeChecked();
  });

  it("goes back a page when Library is chosen again", async () => {
    await installWithModifiedCursorCopy();
    const { user, show } = openLoadout();
    await openTool(user, "Cursor");
    const page = await openSkill(user, "pdf-tools");
    await show("Library");
    expect(page).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Cursor"
    );
  });

  it("doesn't read the Library again just because the user switches screens", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const getLibraryOverview = vi.spyOn(engine, "getLibraryOverview");
    const { show } = openLoadout(engine);
    await findSkillRow("pdf-tools");

    for (const name of ["Updates", "Settings", "Library", "Updates"] as const) {
      await show(name);
    }

    expect(getLibraryOverview).toHaveBeenCalledTimes(1);
  });

  it("shows changes made on one screen on the others", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const { user, show } = openLoadout();
    const page = await openSkill(user, "pdf-tools");
    expect(within(page).queryByRole("switch")).toBeNull();
    await show("Settings");
    await user.click(
      await screen.findByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    );
    await waitForSwitch("Manage Skills for Claude Code", "on");
    await show("Library");
    expect(
      within(page).getByRole("switch", { name: "Claude Code" })
    ).not.toBeChecked();
    expect(await findSideItem("Claude Code")).toBeVisible();
  });

  it("falls back to every Skill when the AI tool on screen is turned off, keeping the search", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    const engine = sandbox.launchEngine();
    const { user } = openLoadout(engine);
    await openTool(user, "Cursor");
    const search = screen.getByRole("searchbox");
    await user.type(search, "forms");
    await engine.setTargetEnabled("cursor", false);
    await fireEvent.focus(window);
    await vi.waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "All Skills"
      )
    );
    expect(search).toHaveValue("forms");
    expect(await findSkillRow("pdf-tools")).toBeVisible();
  });
});

describe("being sent to Updates from outside the window", () => {
  it("waits for the Library to open", async () => {
    await installWithModifiedCursorCopy();
    const engine = sandbox.launchEngine();
    const { hold, held } = holdResponses();
    const { navigate } = renderLoadout({
      ...engine,
      getLibraryOverview: () => hold(() => engine.getLibraryOverview()),
    });
    navigate("updates");
    await setImmediate();
    held[0]!.answer();
    expect(
      await screen.findByRole("heading", { level: 1, name: "Updates" })
    ).toBeVisible();
    expect(await findSideItem("Updates")).toHaveAttribute(
      "aria-current",
      "page"
    );
  });

  it("goes back to the list for Library, from Settings too", async () => {
    await installWithModifiedCursorCopy();
    const { navigate } = renderLoadout(sandbox.launchEngine());
    await findTitle("All Skills");

    for (const name of ["updates", "library", "updates", "settings"] as const) {
      await navigateAndSettle(navigate, name);
    }

    expect(await findTitle("Settings")).toHaveFocus();
    await navigateAndSettle(navigate, "library");
    expect(await findTitle("All Skills")).toHaveFocus();
  });

  it("leaves a first launch where it is", async () => {
    const { navigate } = renderLoadout(sandbox.launchEngine());
    const setup = await findSetup();
    navigate("updates");
    await setImmediate();
    expect(setup).toBeVisible();
  });
});
