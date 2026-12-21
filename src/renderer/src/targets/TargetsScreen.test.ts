import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import antigravityLogo from "@lobehub/icons-static-svg/icons/antigravity-color.svg";
import claudeLogo from "@lobehub/icons-static-svg/icons/claude-color.svg";
import cursorLogo from "@lobehub/icons-static-svg/icons/cursor.svg";
import devinLogo from "@lobehub/icons-static-svg/icons/devin-color.svg";
import geminiLogo from "@lobehub/icons-static-svg/icons/gemini-color.svg";
import copilotLogo from "@lobehub/icons-static-svg/icons/githubcopilot.svg";
import openaiLogo from "@lobehub/icons-static-svg/icons/openai.svg";
import opencodeLogo from "@lobehub/icons-static-svg/icons/opencode.svg";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { expectToast, waitForSwitch } from "../testing/loadout-queries";
import { observeAnnouncements } from "../testing/announcements";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();

async function openTargetsScreen(bridge = sandbox.launchEngine()) {
  const rendered = renderLoadout(bridge);
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "AI Tools" }));
  // The Targets screen looks for AI tools only after the Library screen's
  // first look, which can take over a second on a busy CI runner.
  await vi.waitFor(
    () =>
      expect(
        screen.queryByRole("region", { name: "Detected on this computer" }) ??
          screen.queryByRole("alert")
      ).toBeInTheDocument(),
    { timeout: 3000 }
  );
  return rendered;
}

function moreActionsFor(targetName: string) {
  return screen.getByRole("button", { name: `More actions for ${targetName}` });
}

function expectNoMoreActions(row: HTMLElement) {
  expect(
    within(row).queryByRole("button", { name: /^More actions/ })
  ).not.toBeInTheDocument();
}

async function chooseRemoveAllManagedSkills(
  user: ReturnType<typeof userEvent.setup>,
  targetName: string
) {
  const row = screen.getByRole("listitem", { name: targetName });
  await user.click(moreActionsFor(targetName));
  await user.click(
    within(row).getByRole("menuitem", { name: "Remove all Managed Skills" })
  );
}

async function disableAndDeleteUnchanged(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement
) {
  await user.click(
    within(dialog).getByRole("radio", { name: "Delete unchanged copies" })
  );
  await user.click(
    within(dialog).getByRole("button", {
      name: "Stop and delete unchanged copies",
    })
  );
}

describe("Targets screen", () => {
  it("shows each AI tool's logo beside its name in both Target groups", async () => {
    await sandbox.installAiTool("claude-code");
    await openTargetsScreen();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: /^Other supported AI tools/ }));

    for (const [name, logo] of Object.entries({
      "Claude Code": claudeLogo,
      "OpenAI Codex": openaiLogo,
      Cursor: cursorLogo,
      "GitHub Copilot": copilotLogo,
      "Gemini CLI": geminiLogo,
      "Google Antigravity": antigravityLogo,
      "Devin / Windsurf": devinLogo,
      OpenCode: opencodeLogo,
    })) {
      const row = screen.getByRole("listitem", { name });
      const label = within(row).getByText(name);
      expect(label).toBeVisible();
      const icon = within(label).getByAltText("");
      expect(icon).toBeVisible();
      expect(icon).toHaveAttribute("src", logo);
    }
  });

  it.each([
    ["a Windows notification", { kind: "all" }, "Library"],
    ["a tray shortcut", "settings", "Settings"],
  ] as const)(
    "waits for the disable decision before following %s",
    async (_, destination, name) => {
      await sandbox.enableTargets("claude-code");
      await sandbox.installSkill("acme/tools", pdfToolsFiles, ["claude-code"]);
      const user = userEvent.setup();
      const { navigate } = await openTargetsScreen();
      await user.click(
        await screen.findByRole("switch", {
          name: "Manage Skills for Claude Code",
        })
      );
      const dialog = await screen.findByRole("alertdialog", {
        name: "Stop managing Skills for Claude Code?",
      });
      navigate(destination);
      await new Promise((resolve) => setTimeout(resolve));
      expect(dialog).toBeVisible();
      expect(
        within(dialog).getByRole("radio", { name: "Keep all files" })
      ).toHaveFocus();
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await vi.waitFor(() =>
        expect(screen.getByRole("heading", { name })).toHaveFocus()
      );
    }
  );

  it("opens the selected Skills Folder even when the Target is off and empty", async () => {
    await sandbox.enableTargets("claude-code");
    const claude = sandbox.skillsFolderOf("claude-code");
    const cursor = sandbox.skillsFolderOf("cursor");
    await mkdir(claude, { recursive: true });
    await mkdir(cursor, { recursive: true });
    await openTargetsScreen();
    const user = userEvent.setup();
    const openCursor = screen.getByRole("button", {
      name: `${cursor} · Open Skills Folder for Cursor`,
    });
    openCursor.focus();
    await user.keyboard("{Enter}");
    await vi.waitFor(() => expect(sandbox.openedFolders).toEqual([cursor]));
    expect(openCursor).toHaveFocus();
    expect(
      screen.getByRole("switch", { name: "Manage Skills for Cursor" })
    ).not.toBeChecked();
    await user.click(screen.getByText(claude));
    await vi.waitFor(() =>
      expect(sandbox.openedFolders).toEqual([cursor, claude])
    );
  });

  it("explains a missing Skills Folder without creating it", async () => {
    await sandbox.installAiTool("cursor");
    await openTargetsScreen();
    const user = userEvent.setup();
    const folder = sandbox.skillsFolderOf("cursor");
    await user.click(screen.getByText(folder));
    await expectToast(
      "Loadout couldn't open the Cursor Skills Folder: The folder doesn't exist yet."
    );
    expect(await readdir(join(sandbox.homeDir, ".cursor"))).toEqual([]);
    expect(sandbox.openedFolders).toEqual([]);
    await mkdir(folder);
    await user.click(screen.getByText(folder));
    await vi.waitFor(() => expect(sandbox.openedFolders).toEqual([folder]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("counts enabled detections after switching and after an AI tool disappears", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    const user = userEvent.setup();
    await openTargetsScreen();

    const heading = screen.getByRole("heading", {
      name: /Detected on this computer/i,
    });
    expect(heading).toHaveTextContent("Managing Skills for 1 of 2 AI tools");
    const cursor = screen.getByRole("listitem", { name: "Cursor" });
    expect(within(cursor).getByText("1 Managed Skill")).toBeVisible();
    expect(moreActionsFor("Cursor")).toBeVisible();

    await user.click(
      screen.getByRole("switch", { name: "Manage Skills for Claude Code" })
    );
    await waitForSwitch("Manage Skills for Claude Code", "on");
    expect(heading).toHaveTextContent("Managing Skills for 2 of 2 AI tools");

    await sandbox.hideAiTool("cursor");
    await fireEvent.focus(window);
    await vi.waitFor(() =>
      expect(heading).toHaveTextContent("Managing Skills for 1 of 1 AI tool")
    );
    expect(
      screen.queryByRole("switch", { name: "Manage Skills for Cursor" })
    ).toBeNull();

    await sandbox.hideAiTool("claude-code");
    await fireEvent.focus(window);
    await vi.waitFor(() =>
      expect(heading).toHaveTextContent("Managing Skills for 0 of 0 AI tools")
    );
    expect(
      screen.getByRole("button", { name: /^Other supported AI tools/ })
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
  });

  it("labels shared readers and reveals the other Skills Folders on request", async () => {
    await sandbox.installAiTool("claude-code");
    await mkdir(join(sandbox.homeDir, ".codex"));
    const user = userEvent.setup();

    await openTargetsScreen();

    const detected = await screen.findByRole("region", {
      name: "Detected on this computer",
    });
    const others = screen.getByRole("region", {
      name: "Other supported AI tools",
    });
    expect(within(detected).getByText("Claude Code")).toBeInTheDocument();
    expect(
      within(detected).getByText(join(sandbox.homeDir, ".claude", "skills"))
    ).toBeInTheDocument();
    expect(
      within(detected).getByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    ).not.toBeChecked();
    const codex = within(detected).getByRole("listitem", {
      name: "OpenAI Codex",
    });
    const note =
      "Skills installed for OpenAI Codex are also visible to Cursor, GitHub Copilot, Gemini CLI, Devin / Windsurf, and OpenCode, even without separate copies.";
    expect(within(codex).getByText("Shared folder")).toBeVisible();
    expect(within(codex).getByText(note)).toBeVisible();
    expect(
      within(codex).getByRole("switch", {
        name: "Manage Skills for OpenAI Codex",
      })
    ).toHaveAccessibleDescription(`Shared folder ${note}`);
    expect(
      within(detected).getByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    ).not.toHaveAttribute("aria-describedby");
    const toggle = within(others).getByRole("button", {
      name: /^Other supported AI tools/,
      expanded: false,
    });
    expect(toggle).toHaveAccessibleName(/6 not detected$/);
    expect(within(others).queryByRole("list")).toBeNull();
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(others).getAllByRole("listitem")).toHaveLength(6);
    expect(within(others).getByText("Cursor")).toBeVisible();
    expect(
      within(others).queryByRole("button", { name: /Open Skills Folder/ })
    ).toBeNull();
    expect(within(others).queryByRole("switch")).not.toBeInTheDocument();
    expect(within(others).queryByText("Claude Code")).not.toBeInTheDocument();
    await user.keyboard(" ");
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(others).queryByRole("list")).toBeNull();
  });

  it("keeps the user's disclosure choice while the list of detected AI tools refreshes", async () => {
    await sandbox.enableTargets("cursor");
    const engine = sandbox.launchEngine();
    const refresh = gate();
    let waiting = false;
    await openTargetsScreen({
      ...engine,
      async listTargets() {
        if (waiting) await refresh.waiting;
        return engine.listTargets();
      },
    });
    const toggle = screen.getByRole("button", {
      name: /Other supported AI tools/,
      expanded: false,
    });
    waiting = true;
    await sandbox.installAiTool("claude-code");
    await fireEvent.focus(window);
    await userEvent.setup().click(toggle);
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAccessibleName(/7 not detected/);
    refresh.release();
    await vi.waitFor(() =>
      expect(toggle).toHaveAccessibleName(/6 not detected/)
    );
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("switch", { name: "Manage Skills for Claude Code" })
    ).toBeVisible();
  });

  it("enables a detected Target and keeps it enabled after Loadout restarts", async () => {
    await sandbox.installAiTool("claude-code");
    const user = userEvent.setup();
    const { unmount } = await openTargetsScreen();

    const claudeCodeSwitch = await screen.findByRole("switch", {
      name: "Manage Skills for Claude Code",
    });
    expect(claudeCodeSwitch).not.toBeChecked();
    await user.click(claudeCodeSwitch);
    await waitForSwitch("Manage Skills for Claude Code", "on");
    unmount();
    await openTargetsScreen();

    expect(
      await screen.findByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    ).toBeChecked();
  });

  it("leaves the switch as it was and explains why when a choice cannot be saved", async () => {
    await sandbox.installAiTool("claude-code");
    const user = userEvent.setup();
    await openTargetsScreen({
      ...sandbox.launchEngine(),
      setTargetEnabled: () => Promise.reject(new Error("the disk is full")),
    });

    const claudeCodeSwitch = await screen.findByRole("switch", {
      name: "Manage Skills for Claude Code",
    });
    await user.click(claudeCodeSwitch);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't save your choice for Claude Code: the disk is full"
    );
    expect(claudeCodeSwitch).not.toBeChecked();
  });

  it("clears the explanation once a later choice is saved", async () => {
    await sandbox.installAiTool("claude-code");
    const engine = sandbox.launchEngine();
    let attempts = 0;
    const user = userEvent.setup();
    await openTargetsScreen({
      ...engine,
      setTargetEnabled: (targetId, enabled) => {
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new Error("the disk is full"))
          : engine.setTargetEnabled(targetId, enabled);
      },
    });
    const claudeCodeSwitch = await screen.findByRole("switch", {
      name: "Manage Skills for Claude Code",
    });
    await user.click(claudeCodeSwitch);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "the disk is full"
    );

    await user.click(claudeCodeSwitch);

    await waitForSwitch("Manage Skills for Claude Code", "on");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("disables a Target holding no Managed Skills without asking", async () => {
    await sandbox.enableTargets("claude-code");
    const user = userEvent.setup();
    await openTargetsScreen();

    await user.click(
      await screen.findByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    );

    await waitForSwitch("Manage Skills for Claude Code", "off");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("keeps disable choices pending, wraps focus through the selected radio and forgets deletion on Escape", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const user = userEvent.setup();
    await openTargetsScreen();
    const trigger = screen.getByRole("switch", {
      name: "Manage Skills for Claude Code",
    });
    await user.click(trigger);
    const dialog = within(await screen.findByRole("alertdialog"));
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    const keep = dialog.getByRole("radio", { name: "Keep all files" });
    const remove = dialog.getByRole("radio", {
      name: "Delete unchanged copies",
    });
    await user.keyboard("{ArrowDown}");
    expect(remove).toHaveFocus();
    expect(remove).toBeChecked();
    expect(keep).not.toBeChecked();
    const cleanup = dialog.getByRole("button", {
      name: "Stop and delete unchanged copies",
    });
    expect(trigger).toBeChecked();
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    await user.tab({ shift: true });
    expect(cleanup).toHaveFocus();
    await user.tab();
    expect(remove).toHaveFocus();
    await user.tab();
    expect(cancel).toHaveFocus();
    screen.getByRole("button", { name: "Settings" }).focus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(trigger).toHaveFocus();
    expect(trigger).toBeChecked();
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(pdfToolsFiles);

    await user.keyboard(" ");
    const fresh = await screen.findByRole("radio", { name: "Keep all files" });
    expect(fresh).toHaveFocus();
    expect(fresh).toBeChecked();
    expect(
      screen.getByRole("button", { name: "Stop and keep files" })
    ).toBeVisible();
  });

  it("opens the disable dialog with Keep all files selected and focused, and Cancel leaves the Target enabled", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const user = userEvent.setup();
    const { unmount } = await openTargetsScreen();

    const trigger = screen.getByRole("switch", {
      name: "Manage Skills for Claude Code",
    });
    await user.click(trigger);
    const dialog = await screen.findByRole("alertdialog", {
      name: "Stop managing Skills for Claude Code?",
    });
    expect(dialog).toHaveAccessibleDescription(
      "Loadout will stop managing 1 Skill for Claude Code. Your Library stays intact."
    );
    const choices = within(dialog).getByRole("radiogroup", {
      name: "What happens to the files?",
    });
    const keep = within(choices).getByRole("radio", { name: "Keep all files" });
    expect(keep).toBeChecked();
    expect(keep).toHaveFocus();
    expect(keep).toHaveAccessibleDescription(
      "Loadout will leave the Claude Code Skills Folder as it is and stop checking these copies."
    );
    const remove = within(choices).getByRole("radio", {
      name: "Delete unchanged copies",
    });
    expect(remove).not.toBeChecked();
    expect(remove).toHaveAccessibleDescription(
      "Delete only copies that still match what Loadout installed. Modified copies and Unmanaged Skills stay."
    );
    expect(
      within(dialog).getByRole("button", { name: "Stop and keep files" })
    ).toBeVisible();
    await user.click(remove);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(trigger).toBeChecked();
    unmount();
    await openTargetsScreen();
    expect(
      await screen.findByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    ).toBeChecked();
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("disables a Target and keeps its files, then catches up its unmodified copies once it is enabled again", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const skillsFolder = sandbox.skillsFolderOf("claude-code");
    const before = await filesIn(skillsFolder);
    const user = userEvent.setup();
    await openTargetsScreen();

    const trigger = screen.getByRole("switch", {
      name: "Manage Skills for Claude Code",
    });
    await user.click(trigger);
    const messages = observeAnnouncements();
    await user.keyboard("{ArrowDown}{ArrowUp}");
    expect(screen.getByRole("radio", { name: "Keep all files" })).toBeChecked();
    await user.click(
      screen.getByRole("button", { name: "Stop and keep files" })
    );

    await waitForSwitch("Manage Skills for Claude Code", "off");
    expect(trigger).toHaveFocus();
    await vi.waitFor(() =>
      expect(messages).toEqual([
        "Loadout stopped managing Skills for Claude Code.",
      ])
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    const row = screen.getByRole("listitem", { name: "Claude Code" });
    expect(within(row).getByText("1 Managed Skill")).toBeVisible();
    expectNoMoreActions(row);
    expect(await filesIn(skillsFolder)).toEqual(before);
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    const engine = sandbox.launchEngine();
    const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
      files: { ...pdfToolsFiles, "new.md": "new" },
    });
    await engine.checkForUpdates();
    await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    expect(await filesIn(skillsFolder)).toEqual(before);

    await user.click(
      screen.getByRole("switch", { name: "Manage Skills for Claude Code" })
    );

    await waitForSwitch("Manage Skills for Claude Code", "on");
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual({ ...pdfToolsFiles, "new.md": "new" });
  });

  it("disables a Target and deletes only Synced copies, keeping Modified and Unmanaged files and the Library intact", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    const modifiedCopy = await sandbox.seedTargetFolder(
      "claude-code",
      "slides",
      {
        "notes.md": "mine",
      }
    );
    const unmanaged = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const user = userEvent.setup();
    await openTargetsScreen();

    const trigger = screen.getByRole("switch", {
      name: "Manage Skills for Claude Code",
    });
    await user.click(trigger);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveAccessibleDescription(
      /stop managing 2 Skills for Claude Code/
    );
    const messages = observeAnnouncements();
    await disableAndDeleteUnchanged(user, dialog);

    await expectToast(
      "Loadout stopped managing Skills for Claude Code and removed 1 Managed Skill. Its copy of slides has changes made outside Loadout, so Loadout left it in place."
    );
    await waitForSwitch("Manage Skills for Claude Code", "off");
    expect(trigger).toHaveFocus();
    expect(messages).toEqual([]);
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["notes", "slides"]);
    expect(await filesIn(modifiedCopy)).toEqual({
      ...slidesFiles,
      "notes.md": "mine",
    });
    expect(await filesIn(unmanaged)).toEqual({ "SKILL.md": "my notes Skill" });
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    expect(await filesIn(join(sandbox.dataDir, "library", "slides"))).toEqual(
      slidesFiles
    );
  });

  it("restores the switch during disable cleanup and allows keeping files after a failure", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const user = userEvent.setup();
    const pending = gate();
    await openTargetsScreen({
      ...sandbox.launchEngine(),
      async removeManagedSkillsFromTarget() {
        await pending.waiting;
        throw new Error("the folder is locked");
      },
    });

    const trigger = screen.getByRole("switch", {
      name: "Manage Skills for Claude Code",
    });
    await user.click(trigger);
    await disableAndDeleteUnchanged(
      user,
      await screen.findByRole("alertdialog")
    );
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-disabled", "true");
    await user.keyboard(" ");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    pending.release();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't stop managing Skills for Claude Code: the folder is locked"
    );
    expect(trigger).toHaveFocus();
    expect(trigger).toBeChecked();
    await user.keyboard(" ");
    expect(
      await screen.findByRole("radio", { name: "Keep all files" })
    ).toHaveFocus();
    await user.click(
      screen.getByRole("button", { name: "Stop and keep files" })
    );
    await waitForSwitch("Manage Skills for Claude Code", "off");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("returns focus to the AI Tools heading if the AI tool disappears before disable cleanup", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    const user = userEvent.setup();
    await openTargetsScreen();
    const trigger = screen.getByRole("switch", {
      name: "Manage Skills for Cursor",
    });
    await user.click(trigger);
    const dialog = await screen.findByRole("alertdialog", {
      name: "Stop managing Skills for Cursor?",
    });
    const hidden = await sandbox.hideAiTool("cursor");
    await disableAndDeleteUnchanged(user, dialog);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "couldn't stop managing Skills for Cursor"
    );
    expect(trigger).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "AI Tools" })).toHaveFocus();
    expect(
      await filesIn(join(hidden.movedFolder, "skills", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("names every Modified copy left in a Target", async () => {
    await sandbox.enableTargets("cursor");
    for (const name of ["slides", "notes", "drawings"]) {
      await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), [
        "cursor",
      ]);
      await sandbox.seedTargetFolder("cursor", name, { "local.md": "mine" });
    }
    const user = userEvent.setup();
    await openTargetsScreen();
    await chooseRemoveAllManagedSkills(user, "Cursor");
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Remove all Managed Skills",
      })
    );
    await expectToast(
      "Loadout didn't remove any Managed Skills from Cursor. Its copies of drawings, notes, and slides have changes made outside Loadout, so Loadout left them in place."
    );
    expect(
      (await readdir(sandbox.skillsFolderOf("cursor"))).toSorted()
    ).toEqual(["drawings", "notes", "slides"]);
  });

  it("asks before removing all managed skills from an enabled Target, keeping it enabled and reporting the Modified copies it kept", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      "notes.md": "mine",
    });
    await sandbox.seedTargetFolder("claude-code", "slides", {
      "notes.md": "also mine",
    });
    await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const user = userEvent.setup();
    await openTargetsScreen();
    const row = await screen.findByRole("listitem", { name: "Claude Code" });
    expect(within(row).getByText("2 Managed Skills")).toBeInTheDocument();
    expect(
      within(row).queryByRole("button", { name: /remove/i })
    ).not.toBeInTheDocument();

    await chooseRemoveAllManagedSkills(user, "Claude Code");
    const dialog = await screen.findByRole("alertdialog", {
      name: "Remove all Managed Skills from Claude Code?",
    });
    expect(dialog).toHaveTextContent(
      "Loadout will keep managing Skills for Claude Code"
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Remove all Managed Skills" })
    );

    await expectToast(
      "Loadout didn't remove any Managed Skills from Claude Code. Its copies of pdf-tools and slides have changes made outside Loadout, so Loadout left them in place."
    );
    expect(
      within(row).getByRole("switch", { name: "Manage Skills for Claude Code" })
    ).toBeChecked();
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["notes", "pdf-tools", "slides"]);
  });

  it("offers Remove all Managed Skills only on enabled Targets holding Managed Skills", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    const user = userEvent.setup();
    let { unmount } = await openTargetsScreen();
    const cursorRow = await screen.findByRole("listitem", { name: "Cursor" });
    const claudeRow = screen.getByRole("listitem", { name: "Claude Code" });
    expectNoMoreActions(claudeRow);

    await chooseRemoveAllManagedSkills(user, "Cursor");
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Remove all Managed Skills",
      })
    );

    await expectToast("Loadout removed 1 Managed Skill from Cursor.");
    expectNoMoreActions(cursorRow);
    unmount();
    await sandbox.installSkill("acme/slides", slidesFiles, [
      "claude-code",
      "cursor",
    ]);
    await sandbox.launchEngine().setTargetEnabled("cursor", false);
    ({ unmount } = await openTargetsScreen(
      sandbox.launchEngineWithOpenCodeClash("claude-code")
    ));
    for (const name of ["Claude Code", "Cursor"]) {
      const row = await screen.findByRole("listitem", { name });
      expectNoMoreActions(row);
    }
    unmount();
    await sandbox.launchEngine().setTargetEnabled("cursor", true);
    await sandbox.hideAiTool("cursor");
    await openTargetsScreen();
    const others = await screen.findByRole("region", {
      name: "Other supported AI tools",
    });
    await user.click(within(others).getByRole("button", { expanded: false }));
    expect(
      within(
        within(others).getByRole("listitem", { name: "Cursor" })
      ).queryByRole("button")
    ).not.toBeInTheDocument();
  });

  it("wraps through all current Target actions and jumps to either end", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    const user = userEvent.setup();
    await openTargetsScreen();
    await user.click(moreActionsFor("Cursor"));
    const menu = screen.getByRole("menu");
    // Exercise the menu's public keyboard behavior while cleanup is the
    // only real choice. Supply just the missing items for a three-item menu.
    const actions = within(menu).getAllByRole("menuitem");
    while (actions.length < 3) {
      const button = document.createElement("button");
      button.setAttribute("role", "menuitem");
      button.tabIndex = -1;
      button.textContent = `Action ${actions.length + 1}`;
      menu.append(button);
      actions.push(button);
    }
    const [first, second] = actions;
    const last = actions.at(-1);
    await user.keyboard("{ArrowDown}");
    expect(second).toHaveFocus();
    await user.keyboard("{End}");
    expect(last).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(first).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(last).toHaveFocus();
    await user.keyboard("{Home}");
    expect(first).toHaveFocus();
    await user.tab({ shift: true });
    await user.keyboard("{ArrowUp}");
    expect(last).toHaveFocus();
    await user.tab({ shift: true });
    await user.keyboard("{ArrowDown}");
    expect(first).toHaveFocus();
  });

  it("opens a row's ⋯ menu from the keyboard and closes it on Escape or a click elsewhere, returning focus to its button", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const user = userEvent.setup();
    await openTargetsScreen();
    const claudeRow = await screen.findByRole("listitem", {
      name: "Claude Code",
    });
    const cursorRow = screen.getByRole("listitem", { name: "Cursor" });
    const claudeMore = moreActionsFor("Claude Code");
    const cursorMore = moreActionsFor("Cursor");
    const removeFromClaude = () =>
      within(claudeRow).queryByRole("menuitem", {
        name: "Remove all Managed Skills",
      });

    claudeMore.focus();
    await user.keyboard("{Enter}");
    expect(claudeMore).toHaveAttribute("aria-expanded", "true");
    await vi.waitFor(() => expect(removeFromClaude()).toHaveFocus());
    const menu = within(claudeRow).getByRole("menu");
    for (const key of ["ArrowDown", "Home", "End", "ArrowUp"]) {
      menu.focus();
      await user.keyboard(`{${key}}`);
      expect(removeFromClaude()).toHaveFocus();
    }
    await user.keyboard("{Escape}");
    expect(removeFromClaude()).not.toBeInTheDocument();
    expect(claudeMore).toHaveAttribute("aria-expanded", "false");
    expect(claudeMore).toHaveFocus();

    await user.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(removeFromClaude()).toHaveFocus());
    await user.tab({ shift: true });
    expect(claudeMore).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(removeFromClaude()).not.toBeInTheDocument();
    expect(claudeMore).toHaveFocus();

    await user.click(claudeMore);
    expect(
      within(claudeRow).getByRole("menu", { name: "Actions for Claude Code" })
    ).toBeVisible();
    await user.click(screen.getByRole("heading", { name: "AI Tools" }));
    expect(removeFromClaude()).not.toBeInTheDocument();
    await vi.waitFor(() => expect(claudeMore).toHaveFocus());

    await user.click(claudeMore);
    await user.click(cursorMore);
    await vi.waitFor(() =>
      expect(within(cursorRow).getByRole("menuitem")).toHaveFocus()
    );
    expect(removeFromClaude()).not.toBeInTheDocument();
    expect(claudeMore).toHaveAttribute("aria-expanded", "false");
    expect(within(cursorRow).getByRole("menu")).toBeVisible();

    await user.keyboard("{Escape}");
    expect(cursorMore).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    await user.keyboard("{Enter}");
    expect(
      await screen.findByRole("alertdialog", {
        name: "Remove all Managed Skills from Cursor?",
      })
    ).toBeInTheDocument();
    expect(within(cursorRow).queryByRole("menu")).not.toBeInTheDocument();
  });

  it("opens the disable confirmation modal instead of silently disabling when a Skill was installed after Targets opened", async () => {
    await sandbox.enableTargets("claude-code");
    const user = userEvent.setup();
    await openTargetsScreen();

    // Simulate an in-flight install finishing after Targets mounted with 0 skills.
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);

    await user.click(
      await screen.findByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Stop managing Skills for Claude Code?",
    });
    expect(dialog).toHaveAccessibleDescription(
      /stop managing 1 Skill for Claude Code/
    );
    const keep = within(dialog).getByRole("radio", { name: "Keep all files" });
    expect(keep).toHaveFocus();
    expect(keep).toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Manage Skills for Claude Code" })
    ).toBeChecked();
  });

  it("refuses cleanup and reloads the updated count when Managed Skills changed while the dialog was open", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const user = userEvent.setup();
    await openTargetsScreen();

    await user.click(
      await screen.findByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Stop managing Skills for Claude Code?",
    });
    expect(dialog).toHaveAccessibleDescription(
      /stop managing 1 Skill for Claude Code/
    );

    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);

    await disableAndDeleteUnchanged(user, dialog);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Claude Code's Managed Skills changed while this dialog was open."
    );
    expect(
      screen.getByRole("switch", { name: "Manage Skills for Claude Code" })
    ).toBeChecked();
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["pdf-tools", "slides"]);

    // Retrying now sees the refreshed count of 2 and succeeds.
    await user.click(
      screen.getByRole("switch", { name: "Manage Skills for Claude Code" })
    );
    const retryDialog = await screen.findByRole("alertdialog", {
      name: "Stop managing Skills for Claude Code?",
    });
    expect(retryDialog).toHaveAccessibleDescription(
      /stop managing 2 Skills for Claude Code/
    );
    expect(
      within(retryDialog).getByRole("radio", { name: "Keep all files" })
    ).toBeChecked();
    await disableAndDeleteUnchanged(user, retryDialog);
    await expectToast(
      "Loadout stopped managing Skills for Claude Code and removed 2 Managed Skills."
    );
    await waitForSwitch("Manage Skills for Claude Code", "off");
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
  });

  it("explains why when Loadout cannot look for AI tools", async () => {
    await openTargetsScreen({
      ...sandbox.launchEngine(),
      listTargets: () => Promise.reject(new Error("permission denied")),
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't look for AI tools on this computer: permission denied"
    );
    expect(
      screen.queryByText("Looking for AI tools on this computer…")
    ).not.toBeInTheDocument();
  });

  it("shows both built-in Targets as paused with a plain-words explanation when an override gives them the same Skills Folder", async () => {
    const claudeDir = join(sandbox.homeDir, ".claude");
    const sharedFolder = join(claudeDir, "skills");
    await sandbox.installAiTool("claude-code");
    await openTargetsScreen(
      sandbox.launchEngineWithEnv({ OPENCODE_CONFIG_DIR: claudeDir })
    );

    const detected = await screen.findByRole("region", {
      name: "Detected on this computer",
    });
    const claudeRow = within(detected).getByRole("listitem", {
      name: "Claude Code",
    });
    const opencodeRow = within(detected).getByRole("listitem", {
      name: "OpenCode",
    });

    expect(within(claudeRow).getByText("Paused")).toBeInTheDocument();
    expect(
      within(claudeRow).getAllByText(sharedFolder, { selector: "code" })
    ).toHaveLength(2);
    expect(claudeRow).toHaveTextContent(
      `Claude Code and OpenCode both use ${sharedFolder}, so Loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR, then restart Loadout. Loadout will automatically apply your saved choices for both AI tools.`
    );
    expect(within(claudeRow).queryByRole("switch")).not.toBeInTheDocument();
    expectNoMoreActions(claudeRow);

    expect(within(opencodeRow).getByText("Paused")).toBeInTheDocument();
    expect(opencodeRow).toHaveTextContent(
      `OpenCode and Claude Code both use ${sharedFolder}, so Loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR, then restart Loadout. Loadout will automatically apply your saved choices for both AI tools.`
    );
    expect(within(opencodeRow).queryByRole("switch")).not.toBeInTheDocument();
    expectNoMoreActions(opencodeRow);
  });

  it("flags undetected Paused Targets even with the other AI tools collapsed", async () => {
    await sandbox.enableTargets("cursor");
    await openTargetsScreen(
      sandbox.launchEngineWithEnv({
        OPENCODE_CONFIG_DIR: join(sandbox.homeDir, ".claude", "skills"),
      })
    );
    const others = screen.getByRole("button", {
      name: /^Other supported AI tools/,
      expanded: false,
    });
    expect(others).toHaveAccessibleName(/7 not detected · 2 paused/);
    await userEvent.setup().click(others);
    for (const name of ["OpenCode", "Claude Code"]) {
      const row = screen.getByRole("listitem", { name });
      expect(within(row).getByText("Paused")).toBeVisible();
      expect(row).toHaveTextContent("Change or unset OPENCODE_CONFIG_DIR");
      expect(within(row).queryByRole("switch")).toBeNull();
    }
  });

  it("shows both built-in Targets as paused when one Skills Folder sits inside another, even when undetected", async () => {
    const outerFolder = join(sandbox.homeDir, ".claude", "skills");
    await openTargetsScreen(
      sandbox.launchEngineWithEnv({ OPENCODE_CONFIG_DIR: outerFolder })
    );

    const others = await screen.findByRole("region", {
      name: "Other supported AI tools",
    });
    expect(
      screen.getByText("No supported AI tools were found on this computer.")
    ).toBeVisible();
    expect(
      within(others).getByRole("button", {
        name: /8 not detected/,
        expanded: true,
      })
    ).toBeVisible();
    expect(within(others).getAllByRole("listitem")).toHaveLength(8);
    const claudeRow = within(others).getByRole("listitem", {
      name: "Claude Code",
    });
    const opencodeRow = within(others).getByRole("listitem", {
      name: "OpenCode",
    });

    for (const row of [claudeRow, opencodeRow]) {
      expect(within(row).getByText("Paused")).toBeInTheDocument();
      expect(row).toHaveTextContent(
        `OpenCode's Skills Folder is inside Claude Code's (${outerFolder}), so Loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR, then restart Loadout. Loadout will automatically apply your saved choices for both AI tools.`
      );
      expect(within(row).queryByRole("switch")).not.toBeInTheDocument();
      expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    }
  });

  it("formats every complete path when a paused Target both contains and sits inside another Skills Folder", async () => {
    const outer = join(sandbox.homeDir, ".claude", "skills");
    const middle = join(outer, ".gemini", "skills");
    await openTargetsScreen(
      sandbox.launchEngineWithEnv({
        GEMINI_CLI_HOME: outer,
        OPENCODE_CONFIG_DIR: middle,
      })
    );

    const row = await screen.findByRole("listitem", { name: "Gemini CLI" });
    expect(row).toHaveTextContent(
      `OpenCode's Skills Folder is inside Gemini CLI's (${middle}); Gemini CLI's Skills Folder is inside Claude Code's (${outer})`
    );
    expect(within(row).getAllByText(middle, { selector: "code" })).toHaveLength(
      2
    );
    expect(
      within(row).getByText(outer, { selector: "code" })
    ).toBeInTheDocument();
  });

  it("returns paused Targets to their saved enabled state once the clashing override is removed", async () => {
    const claudeDir = join(sandbox.homeDir, ".claude");
    await sandbox.enableTargets("claude-code");

    const { unmount } = await openTargetsScreen(
      sandbox.launchEngineWithEnv({ OPENCODE_CONFIG_DIR: claudeDir })
    );
    const detectedWhileClashing = await screen.findByRole("region", {
      name: "Detected on this computer",
    });
    const claudeWhileClashing = within(detectedWhileClashing).getByRole(
      "listitem",
      { name: "Claude Code" }
    );
    expect(within(claudeWhileClashing).getByText("Paused")).toBeInTheDocument();
    expect(
      within(claudeWhileClashing).queryByRole("switch")
    ).not.toBeInTheDocument();
    unmount();

    await openTargetsScreen();

    const detectedAfterRecovery = await screen.findByRole("region", {
      name: "Detected on this computer",
    });
    const claudeAfterRecovery = within(detectedAfterRecovery).getByRole(
      "listitem",
      { name: "Claude Code" }
    );
    expect(
      within(claudeAfterRecovery).queryByText("Paused")
    ).not.toBeInTheDocument();
    expect(
      within(claudeAfterRecovery).getByRole("switch", {
        name: "Manage Skills for Claude Code",
      })
    ).toBeChecked();
  });
});
