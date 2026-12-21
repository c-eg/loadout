import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../core/testing/core-sandbox";
import { filesIn, removePath } from "../../core/testing/folder-files";
import { gate } from "../../core/testing/gate";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
  revisedPdfToolsFiles,
  slidesFiles,
} from "../../core/testing/skill-fixtures";
import {
  expandManagedSkillRow,
  findManagedSkillRow,
  findSkill,
  reviewInstallation,
  waitForSwitch,
} from "./testing/loadout-queries";
import { installWithMixedDrift } from "./testing/mixed-drift";
import { renderLoadout } from "./testing/render-loadout";
import { observeAnnouncements, politeRegion } from "./testing/announcements";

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

// Delay the response independently of when the engine takes its snapshot.
function holdResponses() {
  const held: Array<{ answer: () => void; answered: Promise<unknown> }> = [];
  function hold<T>(read: () => Promise<T>) {
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    }).then(read);
    held.push({ answer, answered });
    return answered;
  }
  return { held, hold };
}

function tab(name: string) {
  return within(screen.getByRole("navigation", { name: "Main" })).getByRole(
    "button",
    { name }
  );
}

function publishPdfToolsUpdate() {
  sandbox.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
}

async function installWithModifiedCursorCopy() {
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

function iconStyle(element: Element) {
  const icon = element.querySelector("svg");
  return Object.fromEntries(
    Object.keys(crispOutline).map((name) => [name, icon?.getAttribute(name)])
  );
}

async function setTarget(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  state: "on" | "off"
) {
  await user.click(
    await screen.findByRole("switch", { name: `Manage Skills for ${name}` })
  );
  await waitForSwitch(`Manage Skills for ${name}`, state);
}

function menuIsOpen() {
  return screen.queryByRole("list", { name: "Screens" }) !== null;
}

function openLoadout(engine = sandbox.launchEngine()) {
  const user = userEvent.setup();
  renderLoadout(engine);
  return {
    user,
    show: (name: string) => user.click(tab(name)),
    click: async (name: string) =>
      user.click(await screen.findByRole("button", { name })),
  };
}

async function receiveConfirmationWhileAway() {
  await installWithModifiedCursorCopy();
  const engine = sandbox.launchEngine();
  const { hold, held } = holdResponses();
  const { user, show } = openLoadout({
    ...engine,
    checkTargetCopy: (reference) =>
      hold(() => engine.checkTargetCopy(reference)),
    setSkillActiveInTarget: (change) =>
      hold(() => engine.setSkillActiveInTarget(change)),
  });
  const row = await expandManagedSkillRow("pdf-tools");
  const trigger = within(row).getByRole("switch", {
    name: "Cursor — pdf-tools",
  });
  await user.click(trigger);
  await show("Settings");
  const check = held[0]!;
  check.answer();
  await check.answered;
  await setImmediate();
  return { user, show, row, trigger, finishSave: () => held[1]!.answer() };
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

  it("delivers independent preference saves once after a modal closes", async () => {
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
    await user.click(
      await screen.findByRole("switch", { name: "Auto-apply updates" })
    );
    await show("Library");
    const row = await expandManagedSkillRow("pdf-tools");
    const trigger = within(row).getByRole("button", {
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
      "Appearance saved. Dark.",
      "Auto-apply updates enabled.",
    ]);
    await user.click(trigger);
    await user.keyboard("{Escape}");
    await nextFrame();
    await nextFrame();
    expect(messages).toHaveLength(2);
  });

  it("announces saved Target and Managed Skill switches without toasts", async () => {
    await sandbox.installAiTool("cursor");
    await sandbox.installSkill("acme/documents", pdfToolsFiles, []);
    const { user, show } = openLoadout();
    await show("AI Tools");
    const cursor = within(
      await screen.findByRole("listitem", { name: "Cursor" })
    );
    const messages = observeAnnouncements();
    await setTarget(user, "Cursor", "on");
    await show("Library");
    const row = await expandManagedSkillRow("pdf-tools");
    for (const state of ["on", "off"] as const) {
      await user.click(
        await within(row).findByRole("switch", { name: "Cursor — pdf-tools" })
      );
      await waitForSwitch("Cursor — pdf-tools", state, row);
      // Wait for both Targets refreshes so the initial zero can't satisfy
      // the final check while the disable confirmation would still open.
      await cursor.findByText(
        state === "on" ? "1 Managed Skill" : "0 Managed Skills"
      );
    }
    await show("AI Tools");
    await setTarget(user, "Cursor", "off");
    expect(messages).toEqual([
      "Loadout started managing Skills for Cursor.",
      "pdf-tools active in Cursor.",
      "pdf-tools inactive in Cursor.",
      "Loadout stopped managing Skills for Cursor.",
    ]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("skips the top bar from the first Tab stop while the Library loads", async () => {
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
    const heading = within(screen.getByRole("main")).getByRole("heading", {
      level: 1,
      name: "Library",
    });
    expect(heading).toHaveFocus();
    held[0]!.answer();
    await screen.findByRole("button", { name: "Add to Library" });
    expect(heading).toHaveFocus();
  });

  it("titles the active screen, including an unfinished Add Skill flow", async () => {
    const { show, click } = openLoadout();
    expect(document.title).toBe("Library — Loadout");
    await click("Add to Library");
    expect(document.title).toBe("Add Skill — Loadout");
    await show("AI Tools");
    expect(document.title).toBe("AI Tools — Loadout");
    await show("Settings");
    expect(document.title).toBe("Settings — Loadout");
    await show("Library");
    expect(document.title).toBe("Add Skill — Loadout");
    await click("Cancel");
    expect(document.title).toBe("Library — Loadout");
  });

  it("focuses a delayed confirmation only when its screen is shown again", async () => {
    const { user, show, trigger } = await receiveConfirmationWhileAway();
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(tab("Settings")).toHaveFocus();
    await user.tab({ shift: true });
    expect(tab("AI Tools")).toHaveFocus();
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
      const { user, show, row, trigger, finishSave } =
        await receiveConfirmationWhileAway();
      await show("Library");
      const dialog = await screen.findByRole("alertdialog");
      await user.click(
        within(dialog).getByRole("button", { name: "Delete and turn off" })
      );
      if (moved) tab("AI Tools").focus();
      finishSave();
      await waitForSwitch("Cursor — pdf-tools", "off", row);
      expect(moved ? tab("AI Tools") : trigger).toHaveFocus();
    }
  );

  it("withdraws startup progress if the Library opens before the region is ready", async () => {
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
    await screen.findByRole("button", { name: "Add to Library" });
    await nextFrame();
    expect(messages).toEqual([]);
  });

  it("reports initial loading on each screen until the data arrives", async () => {
    const engine = sandbox.launchEngine();
    const { held, hold } = holdResponses();
    const nextFrame = controlFrames();
    const { show } = openLoadout({
      ...engine,
      getLibraryOverview: () => hold(engine.getLibraryOverview),
      listTargets: () => hold(engine.listTargets),
      getAppearance: () => hold(engine.getAppearance),
      getUpdateSettings: () => hold(engine.getUpdateSettings),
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
    await show("AI Tools");
    expect(region).toHaveTextContent("Looking for AI tools on this computer…");
    await show("Settings");
    expect(politeRegion()).toBe(region);
    expect(messages).toEqual([
      "Opening your Library…",
      "Looking for AI tools on this computer…",
      "Loading appearance…",
      "Loading update settings…",
      "Checking sign-in…",
    ]);
    for (const response of held) response.answer();
    await vi.waitFor(() => expect(region.textContent).toBe(""));
    expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
  });

  it("offers two first Skill routes until a Target is enabled, then goes straight to Add Skill", async () => {
    await sandbox.installAiTool("cursor");
    const { user, show } = openLoadout();
    const start = await screen.findByRole("region", {
      name: "Get started with Skills",
    });
    expect(within(start).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Get started with Skills"
    );
    const choose = within(start).getByRole("button", {
      name: "Choose AI Tools",
    });
    expect(choose).toHaveAccessibleDescription(
      "Choose where Loadout should manage Skills from GitHub."
    );
    expect(
      within(start).getByRole("button", { name: "Add to Library" })
    ).toHaveAccessibleDescription(
      "Save a Skill from GitHub now and choose where to use it later."
    );
    await user.click(choose);
    expect(tab("AI Tools")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { name: "AI Tools" })).toHaveFocus();
    await setTarget(user, "Cursor", "on");
    await show("Library");
    const add = await screen.findByRole("button", {
      name: "Add your first Skill",
    });
    expect(choose).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Check for Updates" })
    ).toBeDisabled();
    await user.click(add);
    expect(
      screen.getByRole("textbox", { name: "GitHub repository" })
    ).toHaveFocus();
  });

  it("drops a disabled Target filter without losing a search made during refresh", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const { held, hold } = holdResponses();
    const { user, show } = openLoadout({
      ...engine,
      getLibraryOverview: vi
        .fn<typeof engine.getLibraryOverview>(() =>
          hold(() => engine.getLibraryOverview())
        )
        .mockImplementationOnce(engine.getLibraryOverview),
    });
    const target = await screen.findByRole("combobox", {
      name: "Filter by AI tool",
    });
    await user.selectOptions(target, "Cursor");
    await show("Settings");
    await engine.setTargetEnabled("cursor", false);
    await fireEvent.focus(window);
    await show("Library");
    expect(target).toHaveDisplayValue("Cursor");
    const search = screen.getByRole("searchbox");
    await user.type(search, "forms");
    held[0]!.answer();
    expect(await findManagedSkillRow("pdf-tools")).toBeVisible();
    expect(search).toHaveValue("forms");
    expect(target).toHaveDisplayValue("All AI tools");
    expect(within(target).queryByRole("option", { name: "Cursor" })).toBeNull();
  });

  it("goes back to the Library from the Loadout brand", async () => {
    const { user, show } = openLoadout();
    await show("Settings");
    const brand = within(screen.getByRole("banner")).getByRole("button", {
      name: "Loadout",
    });
    expect(brand).toHaveAccessibleDescription("Go to Library");
    await user.click(brand);
    expect(tab("Library")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { name: "Library" })).toBeVisible();
  });

  it("keeps each screen as the user left it", async () => {
    sandbox.account.device.interval = 60;
    const { user, show, click } = openLoadout();
    await click("Add to Library");
    const source = screen.getByRole("textbox", { name: "GitHub repository" });
    await user.type(source, "acme/pdf-tools");
    await show("Settings");
    await click("Sign in with GitHub");
    expect(await screen.findByText("WDJB-MJHT")).toBeVisible();
    await show("AI Tools");
    await show("Library");
    expect(
      screen.getByRole("textbox", { name: "GitHub repository" })
    ).toHaveValue("acme/pdf-tools");
    await show("Settings");
    expect(screen.getByText("WDJB-MJHT")).toBeVisible();
  });

  it("doesn't read the Library or Targets again just because the user switches screens", async () => {
    const engine = sandbox.launchEngine();
    const reads = vi.fn<(what: string) => void>();
    const { show } = openLoadout({
      ...engine,
      getLibraryOverview: () => {
        reads("Library");
        return engine.getLibraryOverview();
      },
      listTargets: () => {
        reads("AI Tools");
        return engine.listTargets();
      },
    });
    await screen.findByText(/Get started with Skills/);
    await screen.findByText("Detected on this computer");
    const initialReads = reads.mock.calls.length;
    for (const name of ["AI Tools", "Settings", "Library", "AI Tools"]) {
      await show(name);
    }
    expect(reads).toHaveBeenCalledTimes(initialReads);
  });

  it("shows changes made on another screen when the user comes back", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const { user, show } = openLoadout();
    const row = await expandManagedSkillRow("pdf-tools");
    expect(within(row).queryByRole("switch")).not.toBeInTheDocument();
    await show("AI Tools");
    await user.click(
      await screen.findByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    );
    await waitForSwitch("Manage Skills for Claude Code", "on");
    await show("Library");
    expect(
      await within(row).findByRole("switch", {
        name: "Claude Code — pdf-tools",
      })
    ).not.toBeChecked();
  });

  it("shows a Target enabled while Add Skill was open once the user cancels it", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const { user, show, click } = openLoadout();
    await findManagedSkillRow("pdf-tools");
    await click("Add Skill");
    await show("AI Tools");
    await user.click(
      await screen.findByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    );
    await waitForSwitch("Manage Skills for Claude Code", "on");
    await show("Library");
    await click("Cancel");
    expect(
      await within(await expandManagedSkillRow("pdf-tools")).findByRole(
        "switch",
        { name: "Claude Code — pdf-tools" }
      )
    ).not.toBeChecked();
  });
});

describe("tab attention dots", () => {
  it("marks the Library tab while a Skill has Drift or an update", async () => {
    await installWithModifiedCursorCopy();
    const { user } = openLoadout();
    const row = await expandManagedSkillRow("pdf-tools");
    expect(tab("Library")).toHaveAccessibleDescription(
      "Skill copies need attention"
    );
    expect(tab("AI Tools")).not.toHaveAccessibleDescription();
    await user.click(
      within(row).getByRole("button", {
        name: "Keep local copy of pdf-tools in Cursor",
      })
    );
    await vi.waitFor(() =>
      expect(tab("Library")).not.toHaveAccessibleDescription()
    );
    publishPdfToolsUpdate();
    await user.click(screen.getByRole("button", { name: "Check for Updates" }));
    await vi.waitFor(() =>
      expect(tab("Library")).toHaveAccessibleDescription("Updates available")
    );
  });

  it("clears the Library tab's dot when a change on the Targets screen resolves the Drift", async () => {
    await installWithModifiedCursorCopy();
    const { user, show } = openLoadout();
    await findManagedSkillRow("pdf-tools");
    expect(tab("Library")).toHaveAccessibleDescription(
      "Skill copies need attention"
    );
    await show("AI Tools");
    await user.click(
      await screen.findByRole("switch", { name: "Manage Skills for Cursor" })
    );
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Stop managing Skills for Cursor?",
        })
      ).getByRole("button", { name: "Stop and keep files" })
    );
    await vi.waitFor(() =>
      expect(tab("Library")).not.toHaveAccessibleDescription()
    );
  });

  it("marks the Targets tab while a Target is paused, before the user opens it", async () => {
    await sandbox.installAiTool("claude-code");
    openLoadout(sandbox.launchEngineWithOpenCodeClash("claude-code"));
    await vi.waitFor(() =>
      expect(tab("AI Tools")).toHaveAccessibleDescription("Needs attention")
    );
    expect(tab("Library")).not.toHaveAccessibleDescription();
  });

  it("marks the Targets tab when a Target pauses or resumes while another screen is open", async () => {
    await sandbox.installAiTool("claude-code");
    const engine = sandbox.launchEngine();
    const clashing = sandbox.launchEngineWithOpenCodeClash("claude-code");
    let clash = false;
    openLoadout({
      ...engine,
      listTargets: () => (clash ? clashing : engine).listTargets(),
    });
    await screen.findByText("Detected on this computer");
    expect(tab("AI Tools")).not.toHaveAccessibleDescription();
    clash = true;
    await fireEvent.focus(window);
    await vi.waitFor(() =>
      expect(tab("AI Tools")).toHaveAccessibleDescription("Needs attention")
    );
    clash = false;
    await fireEvent.focus(window);
    await vi.waitFor(() =>
      expect(tab("AI Tools")).not.toHaveAccessibleDescription()
    );
  });
});

describe("Add Skill while Targets change", () => {
  it("focuses the new review heading if matches replace the focused list of selected Skills", async () => {
    await sandbox.enableTargets("cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const { user } = openLoadout(engine);
    await findSkill(user, "acme/pdf-tools");
    await reviewInstallation(user);
    const disclosure = screen.getByText("View selected Skills");
    await user.click(disclosure);
    expect(disclosure).toHaveFocus();

    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "local",
    });
    await fireEvent.focus(window);
    const heading = await screen.findByRole("heading", {
      name: "Keep or overwrite this Skill?",
    });
    expect(heading).toHaveFocus();
    expect(
      screen.getByText(
        "Cursor already has a Skill with the same name. Check it if you want Loadout to replace and manage it. Otherwise, your copy stays untouched."
      )
    ).toBeVisible();
    await user.keyboard("{Enter}");
    expect(
      screen.getByRole("checkbox", { name: "pdf-tools, replace in Cursor" })
    ).not.toBeChecked();
    expect(await engine.listLibrarySkills()).toEqual([]);
  });

  it("keeps focus in review when the focused AI tool loses its last match", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const local = { "SKILL.md": "local" };
    const claudeFolder = await sandbox.seedTargetFolder(
      "claude-code",
      "pdf-tools",
      local
    );
    const cursorFolder = await sandbox.seedTargetFolder(
      "cursor",
      "pdf-tools",
      local
    );
    const { user } = openLoadout();
    await findSkill(user, "acme/pdf-tools");
    await reviewInstallation(user);
    await user.click(
      screen.getByRole("checkbox", {
        name: "pdf-tools, replace in Claude Code",
      })
    );
    const cursor = screen.getByRole("button", { name: /^Cursor/ });
    await user.click(cursor);
    expect(cursor).toHaveFocus();

    await removePath(cursorFolder);
    await fireEvent.focus(window);
    const claude = await screen.findByRole("button", {
      name: /^Claude Code/,
      pressed: true,
    });
    expect(claude).toHaveFocus();
    expect(
      screen.getByRole("button", { name: "Install and replace 1 folder" })
    ).toBeVisible();

    const replacement = screen.getByRole("checkbox", {
      name: "pdf-tools, replace in Claude Code",
    });
    replacement.focus();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", local);
    await fireEvent.focus(window);
    const returned = await screen.findByRole("button", { name: /^Cursor/ });
    expect(returned).toHaveAttribute("aria-pressed", "false");
    expect(replacement).toHaveFocus();
    expect(replacement).toBeChecked();

    await removePath(claudeFolder);
    await fireEvent.focus(window);
    await vi.waitFor(() => expect(returned).toHaveFocus());
    expect(
      screen.getByRole("checkbox", { name: "Replace all in Cursor" })
    ).not.toBeChecked();
    await removePath(cursorFolder);
    await fireEvent.focus(window);
    expect(
      await screen.findByRole("heading", { name: "Ready to install" })
    ).toHaveFocus();
  });

  it("refreshes folders on focus without switching AI tools or extending a previous approval", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const { user } = openLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");
    await screen.findByText("No existing folders to review");
    const cursorFolder = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "local",
    });
    await fireEvent.focus(window);
    await screen.findByRole("button", { name: "Review folders" });
    await reviewInstallation(user);
    expect(
      screen.getByText(/^Cursor already has a Skill with the same name\./)
    ).toBeVisible();
    await user.click(
      screen.getByRole("checkbox", {
        name: "pdf-tools, replace in Cursor",
      })
    );
    const messages = observeAnnouncements();
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      "SKILL.md": "local",
    });
    await fireEvent.focus(window);
    const claude = await screen.findByRole("button", { name: /^Claude Code/ });
    const cursor = screen.getByRole("button", { name: /^Cursor/ });
    expect(cursor).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByText(
        "These AI tools already have a Skill with the same name. Check the copies you want Loadout to replace and manage. Unchecked copies stay untouched."
      )
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Keep or overwrite this Skill?" })
    ).toBeVisible();
    expect(cursor).toHaveTextContent("0 kept · 1 replaced");
    expect(messages).toEqual([]);
    await user.click(claude);
    expect(
      screen.getByRole("checkbox", {
        name: "pdf-tools, replace in Claude Code",
      })
    ).not.toBeChecked();
    await removePath(cursorFolder);
    await fireEvent.focus(window);
    await screen.findByRole("button", { name: "Install 1 Skill" });
    expect(screen.queryByRole("button", { name: /^Cursor/ })).toBeNull();
    expect(
      screen.getByText(/^Claude Code already has a Skill with the same name\./)
    ).toBeVisible();
    expect(
      messages.filter((text) => text.includes("folders will be kept"))
    ).toEqual(["All existing folders will be kept."]);
  });

  it("checks the remaining AI tool for new folders when focus returns and a Target has been disabled", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const { user } = openLoadout(engine);
    await findSkill(user, "acme/pdf-tools");
    await screen.findByText("No existing folders to review");
    await engine.setTargetEnabled("cursor", false);
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      "SKILL.md": "local",
    });
    await fireEvent.focus(window);
    await screen.findByRole("button", { name: "Review folders" });
    expect(screen.queryByRole("checkbox", { name: "Cursor" })).toBeNull();
    await reviewInstallation(user);
    expect(
      screen.getByRole("checkbox", {
        name: "pdf-tools, replace in Claude Code",
      })
    ).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Add to Library" })
    ).toBeVisible();
  });

  it("keeps a selected Target focused when a refresh removes the other Target", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const { user } = openLoadout(engine);
    await findSkill(user, "acme/pdf-tools");
    const claude = await screen.findByRole("checkbox", {
      name: "Claude Code",
    });
    claude.focus();
    await engine.setTargetEnabled("cursor", false);
    await fireEvent.focus(window);
    await vi.waitFor(() =>
      expect(screen.queryByRole("checkbox", { name: "Cursor" })).toBeNull()
    );
    expect(claude).toBeChecked();
    expect(claude).toHaveFocus();
  });

  it("retries a failed preview refresh on return and hands focus from Choose AI Tools to the replacement checkbox", async () => {
    await sandbox.installAiTool("cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const listTargets = vi.fn<typeof engine.listTargets>(engine.listTargets);
    const retry = gate();
    const { user, show, click } = openLoadout({ ...engine, listTargets });
    await findSkill(user, "acme/pdf-tools");
    await click("Choose AI Tools");
    listTargets
      .mockRejectedValueOnce(new Error("Disk busy."))
      .mockImplementationOnce(async () => {
        await retry.waiting;
        return engine.listTargets();
      });
    await setTarget(user, "Cursor", "on");
    await show("Library");
    screen.getByRole("button", { name: "Choose AI Tools" }).focus();
    retry.release();
    const cursor = await screen.findByRole("checkbox", { name: "Cursor" });
    expect(cursor).toHaveFocus();
    expect(cursor).not.toBeChecked();
    expect(screen.getByRole("heading", { name: "pdf-tools" })).toBeVisible();
  });

  it("returns from Choose AI Tools to the same folders and respects edits while the Target read is pending", async () => {
    await sandbox.installAiTool("cursor");
    await sandbox.installAiTool("claude-code");
    sandbox.github.publish("acme/collection", {
      files: {
        "forms/SKILL.md": pdfToolsFiles["SKILL.md"],
        "decks/SKILL.md": slidesFiles["SKILL.md"],
      },
    });
    const engine = sandbox.launchEngine();
    const pending = gate();
    const { user, show, click } = openLoadout({
      ...engine,
      async listTargets() {
        const targets = await engine.listTargets();
        if (targets.some((target) => target.enabled)) await pending.waiting;
        return targets;
      },
    });
    await findSkill(user, "acme/collection");
    const forms = await screen.findByRole("checkbox", { name: "pdf-tools" });
    await user.click(forms);
    await click("Choose AI Tools");
    expect(screen.getByRole("heading", { name: "AI Tools" })).toHaveFocus();
    await setTarget(user, "Cursor", "on");
    await setTarget(user, "Claude Code", "on");
    await show("Library");
    expect(
      screen.getByRole("heading", { name: "Skills in acme/collection" })
    ).toBeVisible();
    expect(forms).toBeChecked();
    await user.click(forms);
    const decks = screen.getByRole("checkbox", { name: "slides" });
    await user.click(decks);
    pending.release();
    const claude = await screen.findByRole("checkbox", { name: "Claude Code" });
    expect(decks).toHaveFocus();
    expect(decks).toBeChecked();
    expect(forms).not.toBeChecked();
    expect(claude).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Cursor" })).not.toBeChecked();
    expect(await engine.listLibrarySkills()).toEqual([]);
    expect(await filesIn(sandbox.homeDir)).toEqual({});

    await user.click(claude);
    await reviewInstallation(user);
    await click("Install 1 Skill");
    const row = await expandManagedSkillRow("slides");
    expect(within(row).getByText("decks")).toBeVisible();
    expect(await filesIn(join(sandbox.dataDir, "library"))).toEqual({
      "slides/SKILL.md": slidesFiles["SKILL.md"],
    });
    expect(await filesIn(sandbox.homeDir)).toEqual({
      ".claude/skills/slides/SKILL.md": slidesFiles["SKILL.md"],
    });
  });

  it("keeps a Target selected during a delayed read that drops a different Target", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.enableTargets("cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    // Return to Add Skill before the refresh that drops Cursor arrives.
    const cursorDisabled = gate();
    const { user, show } = openLoadout({
      ...engine,
      listTargets: async () => {
        const targets = await engine.listTargets();
        if (
          targets.some((target) => target.id === "cursor" && !target.enabled)
        ) {
          await cursorDisabled.waiting;
        }
        return targets;
      },
    });
    await findSkill(user, "acme/pdf-tools");
    expect(
      await screen.findByRole("checkbox", { name: "Cursor" })
    ).toBeChecked();
    await show("AI Tools");
    await setTarget(user, "Claude Code", "on");
    await show("Library");
    const claude = await screen.findByRole("checkbox", { name: "Claude Code" });
    expect(claude).not.toBeChecked();
    await show("AI Tools");
    await setTarget(user, "Cursor", "off");
    await show("Library");
    await user.click(claude);
    cursorDisabled.release();
    await vi.waitFor(() => {
      expect(
        screen.queryByRole("checkbox", { name: "Cursor" })
      ).not.toBeInTheDocument();
    });
    expect(claude).toBeChecked();
    expect(claude).toHaveFocus();
    await reviewInstallation(user);
    expect(screen.getByText("acme/pdf-tools")).toBeVisible();
    await user.click(
      await screen.findByRole("button", { name: "Install 1 Skill" })
    );
    expect(
      await within(await expandManagedSkillRow("pdf-tools")).findByRole(
        "switch",
        { name: "Claude Code — pdf-tools" }
      )
    ).toBeChecked();
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("offers a Target enabled while the Skill was still being found, unticked", async () => {
    await sandbox.installAiTool("claude-code");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    let found!: () => void;
    const finding = new Promise<void>((resolve) => {
      found = resolve;
    });
    const { user, show } = openLoadout({
      ...engine,
      previewSource: async (source) => {
        await finding;
        return engine.previewSource(source);
      },
    });
    await findSkill(user, "acme/pdf-tools");
    await show("AI Tools");
    await setTarget(user, "Claude Code", "on");
    found();
    await show("Library");
    expect(
      await screen.findByRole("checkbox", { name: "Claude Code" })
    ).not.toBeChecked();
  });

  it("drops a Target disabled between two overlapping refreshes", async () => {
    await sandbox.enableTargets("cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    let holding = false;
    const { held, hold } = holdResponses();
    const { user } = openLoadout({
      ...engine,
      // Each read sees the Targets as they were when it was asked for.
      listTargets: () => {
        const read = engine.listTargets();
        if (!holding) return read;
        return hold(() => read);
      },
    });
    await findSkill(user, "acme/pdf-tools");
    expect(
      await screen.findByRole("checkbox", { name: "Cursor" })
    ).toBeChecked();
    screen.getByRole("checkbox", { name: "Cursor" }).focus();
    holding = true;
    await fireEvent.focus(window);
    await engine.setTargetEnabled("cursor", false);
    await fireEvent.focus(window);
    holding = false;
    // The older read lands first, as it would when it started first.
    for (const { answer, answered } of held.splice(0)) {
      answer();
      await answered;
    }
    await vi.waitFor(() =>
      expect(
        screen.queryByRole("checkbox", { name: "Cursor" })
      ).not.toBeInTheDocument()
    );
    expect(
      screen.getByRole("button", { name: "Review installation" })
    ).toHaveFocus();
  });
});

describe("refreshing in the background", () => {
  it("reads one Library overview on opening, focus and completion of a Skill Update Check", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const getLibraryOverview = vi.spyOn(engine, "getLibraryOverview");
    const listTargets = vi.spyOn(engine, "listTargets");
    const listLibrarySkills = vi.spyOn(engine, "listLibrarySkills");
    const listUnmanagedSkills = vi.spyOn(engine, "listUnmanagedSkills");
    const { click } = openLoadout(engine);
    const row = await expandManagedSkillRow("pdf-tools");
    expect(getLibraryOverview).toHaveBeenCalledTimes(1);

    await sandbox.enableTargets("cursor");
    await fireEvent.focus(window);
    await within(row).findByRole("switch", { name: "Cursor — pdf-tools" });
    expect(getLibraryOverview).toHaveBeenCalledTimes(2);

    publishPdfToolsUpdate();
    await click("Check for Updates");
    await within(row).findByRole("button", { name: "Update pdf-tools" });
    expect(getLibraryOverview).toHaveBeenCalledTimes(3);
    // Only the independently mounted Targets screen reads Targets on opening and focus.
    expect(listTargets).toHaveBeenCalledTimes(2);
    expect(listLibrarySkills).not.toHaveBeenCalled();
    expect(listUnmanagedSkills).not.toHaveBeenCalled();
  });

  it("preserves Library choices made during a failed update reload through retry", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    const engine = sandbox.launchEngine();
    const { held, hold } = holdResponses();
    const { user, click } = openLoadout({
      ...engine,
      getLibraryOverview: vi
        .fn<typeof engine.getLibraryOverview>(engine.getLibraryOverview)
        .mockImplementationOnce(engine.getLibraryOverview)
        .mockImplementationOnce(() =>
          hold(async () => {
            throw new Error("Disk busy.");
          })
        ),
    });
    await click("Check for Updates");
    await vi.waitFor(() => expect(held).toHaveLength(1));
    await user.type(screen.getByRole("searchbox"), "forms");
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Filter by AI tool" }),
      "Cursor"
    );
    await click("Expand pdf-tools");
    held[0]!.answer();
    expect(await screen.findByRole("alert")).toHaveTextContent("Disk busy.");
    await fireEvent.focus(window);
    expect(await screen.findByRole("searchbox")).toHaveValue("forms");
    expect(
      screen.getByRole("combobox", { name: "Filter by AI tool" })
    ).toHaveDisplayValue("Cursor");
    expect(
      screen.getByRole("button", { name: "Collapse pdf-tools" })
    ).toBeVisible();
  });

  it("keeps the last good Library after a failed refresh and catches up on focus", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const getLibraryOverview = vi.fn<typeof engine.getLibraryOverview>(() =>
      engine.getLibraryOverview()
    );
    openLoadout({ ...engine, getLibraryOverview });
    const row = await expandManagedSkillRow("pdf-tools");
    await sandbox.enableTargets("cursor");
    getLibraryOverview.mockRejectedValueOnce(new Error("Disk busy."));
    await fireEvent.focus(window);
    // Let the rejected overview and Vue's render queue settle before retrying.
    await setImmediate();
    expect(getLibraryOverview).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(row).toBeInTheDocument();
    expect(row).toBeVisible();
    expect(
      within(row).queryByRole("switch", { name: "Cursor — pdf-tools" })
    ).toBeNull();
    await fireEvent.focus(window);
    expect(
      await within(row).findByRole("switch", { name: "Cursor — pdf-tools" })
    ).toBeVisible();
  });

  it("retries a Library that couldn't open once, keeping Add Skill opened afterwards", async () => {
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
    expect(await screen.findByRole("alert")).toHaveTextContent(/Disk busy/);
    await fireEvent.focus(window);
    await show("AI Tools");
    await show("Library");
    await vi.waitFor(() => expect(held).not.toHaveLength(0));
    const [firstRetry, ...laterRetries] = held.splice(0);
    firstRetry!.answer();
    await click("Add to Library");
    for (const { answer, answered } of laterRetries) {
      answer();
      await answered;
    }
    await new Promise((resolve) => setTimeout(resolve));
    expect(
      screen.getByRole("textbox", { name: "GitHub repository" })
    ).toBeInTheDocument();
    expect(reads).toBe(2);
  });

  it("retries Targets that couldn't be found once, keeping a question asked afterwards", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const engine = sandbox.launchEngine();
    let reachable = false;
    const { held, hold } = holdResponses();
    const { user, show } = openLoadout({
      ...engine,
      listTargets: () => {
        if (!reachable) return Promise.reject(new Error("Permission denied."));
        return hold(() => engine.listTargets());
      },
    });
    await show("AI Tools");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Permission denied/
    );
    reachable = true;
    await fireEvent.focus(window);
    await show("Library");
    await show("AI Tools");
    await vi.waitFor(() => expect(held).not.toHaveLength(0));
    held.shift()!.answer();
    await user.click(
      await screen.findByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    );
    const question = await screen.findByRole("alertdialog", {
      name: "Stop managing Skills for Claude Code?",
    });
    for (const { answer, answered } of held.splice(0)) {
      answer();
      await answered;
    }
    await new Promise((resolve) => setTimeout(resolve));
    expect(question).toBeInTheDocument();
  });

  it("keeps the newest Targets when two refreshes overlap", async () => {
    await sandbox.installAiTool("claude-code");
    const engine = sandbox.launchEngine();
    const clashing = sandbox.launchEngineWithOpenCodeClash("claude-code");
    let clash = false;
    let holding = false;
    const { held, hold } = holdResponses();
    openLoadout({
      ...engine,
      // Each read sees the folders as they were when it was asked for.
      listTargets: () => {
        const source = clash ? clashing : engine;
        if (!holding) return source.listTargets();
        return hold(() => source.listTargets());
      },
    });
    await screen.findByText("Detected on this computer");
    holding = true;
    await fireEvent.focus(window);
    clash = true;
    await fireEvent.focus(window);
    holding = false;
    // The older read lands first, as it would when it started first.
    for (const { answer, answered } of held.splice(0)) {
      answer();
      await answered;
    }
    await vi.waitFor(() =>
      expect(tab("AI Tools")).toHaveAccessibleDescription("Needs attention")
    );
  });

  it("looks again once the Library's first read finishes if Targets changed meanwhile", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    let answer!: () => void;
    const firstAnswer = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const { user, show } = openLoadout({
      ...engine,
      getLibraryOverview: async () => {
        const overview = await engine.getLibraryOverview();
        await firstAnswer;
        return overview;
      },
    });
    await show("AI Tools");
    await user.click(
      await screen.findByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    );
    await waitForSwitch("Manage Skills for Claude Code", "on");
    answer();
    await show("Library");
    expect(
      await within(await expandManagedSkillRow("pdf-tools")).findByRole(
        "switch",
        { name: "Claude Code — pdf-tools" }
      )
    ).not.toBeChecked();
  });
});

describe("icons", () => {
  it("marks tabs, actions and status badges with Crisp Outline icons", async () => {
    await installWithMixedDrift(sandbox);
    publishPdfToolsUpdate();
    const { user } = openLoadout();
    await user.click(
      await screen.findByRole("button", { name: "Check for Updates" })
    );
    const row = await expandManagedSkillRow("pdf-tools");
    await within(row).findByRole("button", { name: "Update pdf-tools" });
    expect(tab("Library")).toHaveAccessibleDescription(
      "Updates available. Skill copies need attention"
    );

    const marked = [
      ...["Library", "AI Tools", "Settings"].map(tab),
      ...["Add Skill", /^Check again at /, "Update All"].map((name) =>
        screen.getByRole("button", { name })
      ),
      ...["Update pdf-tools", "Remove from Library — pdf-tools"].map((name) =>
        within(row).getByRole("button", { name })
      ),
      ...["Modified", "Missing"].flatMap((badge) =>
        within(row).getAllByText(badge)
      ),
      within(row).getByRole("link", {
        name: "View changes for pdf-tools (opens in browser)",
      }),
    ];
    for (const element of marked) {
      expect(iconStyle(element)).toEqual(crispOutline);
    }
    for (const icon of document.querySelectorAll("svg")) {
      expect(iconStyle(icon.parentElement!)).toEqual(crispOutline);
    }
  });
});

describe("menu for a narrow top bar", () => {
  it("lists every screen with its attention dot and switches to the chosen one", async () => {
    await installWithModifiedCursorCopy();
    const { user } = openLoadout();
    await findManagedSkillRow("pdf-tools");
    const menuButton = tab("Menu");
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
    expect(menuButton).toHaveAccessibleDescription("Needs attention");
    await user.click(menuButton);
    expect(menuButton).toHaveAttribute("aria-expanded", "true");
    const menu = screen.getByRole("list", { name: "Screens" });
    const library = within(menu).getByRole("button", { name: "Library" });
    expect(library).toHaveAttribute("aria-current", "page");
    expect(library).toHaveAccessibleDescription("Skill copies need attention");
    expect(
      within(menu).getByRole("button", { name: "AI Tools" })
    ).not.toHaveAccessibleDescription();
    await user.click(within(menu).getByRole("button", { name: "AI Tools" }));
    expect(
      screen.queryByRole("list", { name: "Screens" })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "AI Tools" })
    ).toHaveFocus();
  });

  it("focuses the active heading even when reselecting Library during Add Skill", async () => {
    const { user, click } = openLoadout();
    await click("Add to Library");
    for (const name of ["Settings", "Library", "Library"]) {
      await user.click(tab("Menu"));
      const menu = screen.getByRole("list", { name: "Screens" });
      within(menu).getByRole("button", { name }).focus();
      await user.keyboard("{Enter}");
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: name === "Library" ? "Add Skill" : name,
        })
      ).toHaveFocus();
    }
  });

  it("closes on Escape or a click elsewhere, returning focus to its button", async () => {
    const { user } = openLoadout();
    const menuButton = tab("Menu");
    await user.click(menuButton);
    await user.keyboard("{Escape}");
    expect(menuIsOpen()).toBe(false);
    expect(menuButton).toHaveFocus();
    await user.click(menuButton);
    await user.click(await screen.findByRole("heading", { name: "Library" }));
    expect(menuIsOpen()).toBe(false);
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
    await vi.waitFor(() => expect(menuButton).toHaveFocus());
  });

  it("closes when focus moves on, leaving it where the user put it", async () => {
    const { user } = openLoadout();
    const menuButton = tab("Menu");
    await user.click(menuButton);
    const menu = screen.getByRole("list", { name: "Screens" });
    await user.tab();
    expect(within(menu).getByRole("button", { name: "Library" })).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(menu).toBeVisible();
    await user.tab();
    expect(
      screen.queryByRole("list", { name: "Screens" })
    ).not.toBeInTheDocument();
    const movedTo = document.activeElement;
    expect(movedTo).not.toBe(document.body);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(movedTo);
  });
});
