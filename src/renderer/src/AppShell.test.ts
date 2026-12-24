import { setImmediate } from "node:timers/promises";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { Destination } from "../../shared/loadout-bridge";
import { useCoreSandbox } from "../../core/testing/core-sandbox";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
  revisedPdfToolsFiles,
  slidesFiles,
} from "../../core/testing/skill-fixtures";
import { observeAnnouncements, politeRegion } from "./testing/announcements";
import { holdResponses } from "./testing/hold-responses";
import {
  findPlace,
  findSkillRow,
  findSkills,
  openSkill,
  openTool,
  showUpdates,
  tab,
  waitForSwitch,
} from "./testing/loadout-queries";
import { installWithMixedDrift } from "./testing/mixed-drift";
import { renderLoadout } from "./testing/render-loadout";

const sandbox = useCoreSandbox();

afterEach(() => {
  vi.useRealTimers();
});

function controlFrames() {
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
  });
  return async () => {
    vi.advanceTimersToNextFrame();
    await setImmediate();
  };
}

function publishPdfToolsUpdate() {
  sandbox.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
}

async function installWithEditedCursorCopy() {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
  await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
}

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

function openLoadout(engine = sandbox.launchEngine()) {
  const user = userEvent.setup();
  renderLoadout(engine);
  return {
    user,
    show: (name: "Library" | "Updates" | "Settings") =>
      name === "Updates" ? showUpdates(user) : user.click(tab(name)),
    click: async (name: string) =>
      user.click(await screen.findByRole("button", { name })),
  };
}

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
  await installWithEditedCursorCopy();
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
    await installWithEditedCursorCopy();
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
      if (moved) tab("Settings").focus();
      finishSave();
      await waitForSwitch("pdf-tools in Cursor", "off");
      expect(moved ? tab("Settings") : trigger).toHaveFocus();
    }
  );

  it("moves on from a question whose switch is on a page the user has left", async () => {
    await installWithEditedCursorCopy();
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
    const settings = async (name: string) =>
      user.click(
        screen.getByRole("switch", { name: `Manage Skills for ${name}` })
      );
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
    await installWithEditedCursorCopy();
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
    await installWithEditedCursorCopy();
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
    for (const name of ["Updates", "Settings", "Library", "Updates"] as const)
      await show(name);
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
    expect(await findPlace("Claude Code")).toBeVisible();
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

describe("loading", () => {
  it("withdraws startup progress if the Library opens before the region is ready", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const { held, hold } = holdResponses();
    const nextFrame = controlFrames();
    openLoadout({
      ...engine,
      getLibraryOverview: () => hold(engine.getLibraryOverview),
    });
    const messages = observeAnnouncements();
    await nextFrame();
    held[0]!.answer();
    await findSkillRow("pdf-tools");
    await nextFrame();
    expect(messages).toEqual([]);
  });

  it("reports initial loading on each screen until the data arrives", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const { held, hold } = holdResponses();
    const nextFrame = controlFrames();
    const { show } = openLoadout({
      ...engine,
      getLibraryOverview: () => hold(engine.getLibraryOverview),
      getAppearance: () => hold(engine.getAppearance),
      getGitHubStatus: () => hold(engine.getGitHubStatus),
    });
    const region = politeRegion();
    expect(region.textContent).toBe("");
    const messages = observeAnnouncements();
    await nextFrame();
    expect(region.textContent).toBe("");
    await nextFrame();
    expect(region).toHaveTextContent("Opening your Library…");
    expect(screen.queryAllByRole("status", { hidden: true })).toHaveLength(0);
    await show("Settings");
    expect(politeRegion()).toBe(region);
    expect(messages).toEqual([
      "Opening your Library…",
      "Looking for AI tools on this computer…",
      "Loading theme…",
      "Checking sign-in…",
    ]);
    for (const response of held) response.answer();
    await vi.waitFor(() => expect(region.textContent).toBe(""));
    expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
  });
});

describe("what needs attention", () => {
  it("counts the new versions on Updates, but not edits or in the top bar", async () => {
    await installWithEditedCursorCopy();
    const { show, click } = openLoadout();
    await findSkillRow("pdf-tools");
    const updates = await findPlace("Updates");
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

describe("being sent to Updates from outside the window", () => {
  it("waits for the Library to open", async () => {
    await installWithEditedCursorCopy();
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
    expect(await findPlace("Updates")).toHaveAttribute("aria-current", "page");
  });

  it("goes back to the list for Library, from Settings too", async () => {
    await installWithEditedCursorCopy();
    const { navigate } = renderLoadout(sandbox.launchEngine());
    await findTitle("All Skills");
    for (const name of ["updates", "library", "updates", "settings"] as const)
      await navigateAndSettle(navigate, name);
    expect(await findTitle("Settings")).toHaveFocus();
    await navigateAndSettle(navigate, "library");
    expect(await findTitle("All Skills")).toHaveFocus();
  });

  it("leaves a first launch where it is", async () => {
    const { navigate } = renderLoadout(sandbox.launchEngine());
    const setup = await screen.findByRole("heading", {
      level: 1,
      name: "Set up Loadout",
    });
    navigate("updates");
    await setImmediate();
    expect(setup).toBeVisible();
  });
});

describe("refreshing in the background", () => {
  it("reads the Library once on opening, on focus and after a Skill Update Check", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const getLibraryOverview = vi.spyOn(engine, "getLibraryOverview");
    const { show, click } = openLoadout(engine);
    await findSkillRow("pdf-tools");
    expect(getLibraryOverview).toHaveBeenCalledTimes(1);

    await sandbox.enableTargets("cursor");
    await fireEvent.focus(window);
    await findPlace("Cursor");
    expect(getLibraryOverview).toHaveBeenCalledTimes(2);

    publishPdfToolsUpdate();
    await show("Updates");
    await click("Check now");
    await screen.findByRole("button", { name: "Update pdf-tools" });
    expect(getLibraryOverview).toHaveBeenCalledTimes(3);
  });

  it("keeps the last good Library after a failed refresh and catches up on focus", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const getLibraryOverview = vi.fn<typeof engine.getLibraryOverview>(
      engine.getLibraryOverview
    );
    openLoadout({ ...engine, getLibraryOverview });
    const row = await findSkillRow("pdf-tools");
    await sandbox.enableTargets("cursor");
    getLibraryOverview.mockRejectedValueOnce(new Error("Disk busy."));
    await fireEvent.focus(window);
    // Let the rejected overview and Vue's render queue settle before retrying.
    await setImmediate();
    expect(getLibraryOverview).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(row).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Cursor/ })).toBeNull();
    await fireEvent.focus(window);
    expect(await findPlace("Cursor")).toBeVisible();
  });

  it("opens a Library that failed at first only once, keeping what the user did next", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    let reads = 0;
    const { held, hold } = holdResponses();
    const { show, click } = openLoadout({
      ...engine,
      getLibraryOverview: () => {
        reads += 1;
        if (reads === 1) return Promise.reject(new Error("Disk busy."));
        return hold(() => engine.getLibraryOverview());
      },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't open your Library: Disk busy."
    );
    await fireEvent.focus(window);
    await show("Settings");
    await show("Library");
    await vi.waitFor(() => expect(held).not.toHaveLength(0));
    held[0]!.answer();
    await click("Add Skills");
    await setImmediate();
    expect(
      screen.getByRole("textbox", { name: "GitHub repository" })
    ).toBeVisible();
    expect(reads).toBe(2);
  });

  it("tries again when the user asks after the Library couldn't open", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const { click } = openLoadout({
      ...engine,
      getLibraryOverview: vi
        .fn<typeof engine.getLibraryOverview>(engine.getLibraryOverview)
        .mockRejectedValueOnce(new Error("Disk busy.")),
    });
    await click("Try again");
    expect(screen.getByRole("main")).toHaveFocus();
    expect(await findSkillRow("pdf-tools")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the newest AI tools when two refreshes overlap", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const clashing = sandbox.launchEngineWithOpenCodeClash("claude-code");
    let clash = false;
    let holding = false;
    const { held, hold } = holdResponses();
    openLoadout({
      ...engine,
      // Each read sees the folders as they were when it was asked for.
      getLibraryOverview: () => {
        const read = (clash ? clashing : engine).getLibraryOverview();
        return holding ? hold(() => read) : read;
      },
    });
    await findSkillRow("pdf-tools");
    holding = true;
    await fireEvent.focus(window);
    clash = true;
    await fireEvent.focus(window);
    holding = false;
    for (const { answer, answered } of held.splice(0)) {
      answer();
      await answered;
    }
    await vi.waitFor(() =>
      expect(tab("Settings")).toHaveAccessibleDescription(
        "An AI tool is paused"
      )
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
  for (const icon of icons) expect(iconStyle(icon)).toEqual(crispOutline);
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
