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
import type { CoreEngine } from "../../../core/api";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn, removePath } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import {
  expectToast,
  findAddButton,
  findSkills,
  tab,
  waitForSwitch,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();
const manageClaude = "Manage Skills for Claude Code";

async function openAiTools(bridge: CoreEngine = sandbox.launchEngine()) {
  const user = userEvent.setup();
  const rendered = renderLoadout(bridge);
  // The menu bar arrives with the Library, after first-launch setup if any.
  const start = await screen.findByRole("heading", {
    level: 1,
    name: /^(All Skills|Set up Loadout)$/,
  });
  if (start.textContent.includes("Set up"))
    await user.click(screen.getByRole("button", { name: "Skip for now" }));
  await user.click(tab("Settings"));
  const tools = within(screen.getByRole("region", { name: "AI tools" }));
  return { user, tools, ...rendered };
}

async function askToStop(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("switch", { name: manageClaude }));
  return screen.findByRole("alertdialog", {
    name: "Stop managing Claude Code?",
  });
}

describe("AI tools in Settings", () => {
  it("shows each AI tool with its logo", async () => {
    for (const folder of [
      ".claude",
      ".codex",
      ".cursor",
      ".copilot",
      ".gemini/tmp",
      ".gemini/antigravity",
      ".codeium/windsurf",
      ".config/opencode",
    ])
      await mkdir(join(sandbox.homeDir, folder), { recursive: true });
    const { tools } = await openAiTools();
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
      const row = tools.getByRole("listitem", { name });
      expect(within(row).getByText(name)).toBeVisible();
      expect(within(row).getByAltText("")).toHaveAttribute("src", logo);
    }
    expect(tools.queryByText("Not installed")).toBeNull();
  });

  it("says which are on or not installed, and nothing about their Skills", async () => {
    await sandbox.enableTargets("cursor", "codex");
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    const { user, tools } = await openAiTools();
    const row = (name: string) => within(tools.getByRole("listitem", { name }));
    for (const name of ["Cursor", "OpenAI Codex", "Claude Code"])
      expect(tools.getByRole("listitem", { name })).toHaveTextContent(
        new RegExp(`^${name}\\s*Open folder$`)
      );
    expect(tools.getByText("2 of 3 on")).toBeVisible();
    expect(row("Gemini CLI").getByText("Not installed")).toBeVisible();

    await user.click(tools.getByRole("switch", { name: manageClaude }));
    await waitForSwitch(manageClaude, "on");
    expect(tools.getByText("3 of 3 on")).toBeVisible();

    await sandbox.hideAiTool("cursor");
    await fireEvent.focus(window);
    expect(await row("Cursor").findByText("Not installed")).toBeVisible();
    expect(tools.getByText("2 of 2 on")).toBeVisible();
  });

  it("lists the ones that aren't installed last, with nothing to press", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.installAiTool("github-copilot");
    const { tools } = await openAiTools();
    const rows = tools.getAllByRole("listitem");
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "Claude Code",
      "GitHub Copilot",
      "OpenAI Codex",
      "Cursor",
      "Gemini CLI",
      "Google Antigravity",
      "Devin / Windsurf",
      "OpenCode",
    ]);
    expect(within(rows[1]!).getByRole("switch")).toBeVisible();
    for (const row of rows.slice(2)) {
      expect(row).toHaveTextContent("Not installed");
      expect(within(row).queryByRole("switch")).toBeNull();
      expect(within(row).queryByRole("button")).toBeNull();
    }
  });

  it("keeps an AI tool on after Loadout restarts", async () => {
    await sandbox.installAiTool("claude-code");
    const { user, unmount } = await openAiTools();
    const manage = screen.getByRole("switch", { name: manageClaude });
    expect(manage).not.toBeChecked();
    await user.click(manage);
    await waitForSwitch(manageClaude, "on");
    unmount();
    await openAiTools();
    expect(screen.getByRole("switch", { name: manageClaude })).toBeChecked();
  });

  it("opens an AI tool's folder even while it is off, without creating it", async () => {
    await sandbox.installAiTool("cursor");
    const { user } = await openAiTools();
    const open = screen.getByRole("button", { name: "Open folder for Cursor" });
    await user.click(open);
    await expectToast(
      `Loadout couldn't open the Cursor Skills Folder: There's no folder at ${sandbox.skillsFolderOf("cursor")} yet.`
    );
    expect(await readdir(join(sandbox.homeDir, ".cursor"))).toEqual([]);
    const folder = sandbox.skillsFolderOf("cursor");
    await mkdir(folder);
    open.focus();
    await user.keyboard("{Enter}");
    await vi.waitFor(() => expect(sandbox.openedFolders).toEqual([folder]));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(open).toHaveFocus();
  });

  it("explains a choice that couldn't be saved until a later one is", async () => {
    await sandbox.installAiTool("claude-code");
    const engine = sandbox.launchEngine();
    const { user } = await openAiTools({
      ...engine,
      setTargetEnabled: vi
        .fn<typeof engine.setTargetEnabled>(engine.setTargetEnabled)
        .mockRejectedValueOnce(new Error("the disk is full")),
    });
    const manage = screen.getByRole("switch", { name: manageClaude });
    await user.click(manage);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't save your choice for Claude Code: the disk is full"
    );
    expect(manage).not.toBeChecked();
    expect(manage).toHaveFocus();
    await user.click(manage);
    await waitForSwitch(manageClaude, "on");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the switch focused and unchanged while it saves", async () => {
    await sandbox.installAiTool("claude-code");
    const pending = gate();
    const engine = sandbox.launchEngine();
    const { user } = await openAiTools({
      ...engine,
      async setTargetEnabled(...args) {
        await pending.waiting;
        return engine.setTargetEnabled(...args);
      },
    });
    const manage = screen.getByRole("switch", { name: manageClaude });
    await user.click(manage);
    expect(manage).toBeEnabled();
    expect(manage).toHaveAttribute("aria-disabled", "true");
    await user.keyboard(" ");
    expect(manage).not.toBeChecked();
    pending.release();
    await waitForSwitch(manageClaude, "on");
    expect(manage).toHaveFocus();
  });

  it("lets the user try again when the Library can't be read", async () => {
    await sandbox.installAiTool("claude-code");
    const engine = sandbox.launchEngine();
    let readable = true;
    const { user } = await openAiTools({
      ...engine,
      async getLibraryOverview() {
        if (readable) return engine.getLibraryOverview();
        readable = true;
        throw new Error("Disk busy.");
      },
    });
    readable = false;
    await user.click(screen.getByRole("switch", { name: manageClaude }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Disk busy.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("heading", { name: "Settings" })).toHaveFocus();
    await waitForSwitch(manageClaude, "on");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("moves focus to the heading if the AI tool goes away during a change", async () => {
    await sandbox.installAiTool("claude-code");
    const { user } = await openAiTools({
      ...sandbox.launchEngine(),
      async setTargetEnabled() {
        await sandbox.hideAiTool("claude-code");
        throw new Error("Tool removed");
      },
    });
    await user.click(screen.getByRole("switch", { name: manageClaude }));
    await screen.findByRole("alert");
    expect(screen.getByRole("heading", { name: "AI tools" })).toHaveFocus();
  });
});

describe("stopping Loadout from managing an AI tool", () => {
  it("doesn't ask when there is nothing to decide", async () => {
    await sandbox.enableTargets("claude-code");
    const { user } = await openAiTools();
    await user.click(screen.getByRole("switch", { name: manageClaude }));
    await waitForSwitch(manageClaude, "off");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("doesn't ask about copies that are already gone, or count them", async () => {
    await sandbox.enableTargets("claude-code");
    for (const name of ["alpha", "beta"])
      await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), [
        "claude-code",
      ]);
    await removePath(sandbox.skillFolderIn("claude-code", "alpha"));
    const { user } = await openAiTools();
    const claude = screen.getByRole("switch", { name: manageClaude });
    await user.click(claude);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Loadout put 1 Skill in Claude Code.");
    await user.click(
      within(dialog).getByRole("button", { name: /^Delete it from/ })
    );
    await expectToast(
      "Loadout stopped managing Skills for Claude Code and deleted 1 Skill there."
    );
  });

  it("stops at once when every copy is already gone", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/alpha", namedSkillFiles("alpha"), [
      "claude-code",
    ]);
    await removePath(sandbox.skillFolderIn("claude-code", "alpha"));
    const { user } = await openAiTools();
    await user.click(screen.getByRole("switch", { name: manageClaude }));
    await waitForSwitch(manageClaude, "off");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks what happens to the Skills, starting on Cancel", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const { user } = await openAiTools();
    const dialog = await askToStop(user);
    const trigger = screen.getByRole("switch", {
      name: manageClaude,
      hidden: true,
    });
    expect(dialog).toHaveAccessibleDescription(
      "Loadout put 1 Skill in Claude Code. What should happen to it?"
    );
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    await user.tab();
    expect(
      within(dialog).getByRole("button", { name: /^Leave it in Claude Code/ })
    ).toHaveFocus();
    await user.tab({ shift: true });
    expect(cancel).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(trigger).toHaveFocus();
    expect(trigger).toBeChecked();
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("leaves the Skills in place, then catches them up when it's turned on again", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const skillsFolder = sandbox.skillsFolderOf("claude-code");
    const { user } = await openAiTools();
    const dialog = await askToStop(user);
    const messages = observeAnnouncements();
    await user.click(within(dialog).getByRole("button", { name: /^Leave it/ }));
    await waitForSwitch(manageClaude, "off");
    const manage = screen.getByRole("switch", { name: manageClaude });
    expect(manage).toHaveFocus();
    await vi.waitFor(() =>
      expect(messages).toEqual([
        "Loadout stopped managing Skills for Claude Code.",
      ])
    );
    const engine = sandbox.launchEngine();
    const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
      files: { ...pdfToolsFiles, "new.md": "new" },
    });
    await engine.checkForUpdates();
    await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    expect(await filesIn(join(skillsFolder, "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
    await user.click(manage);
    await waitForSwitch(manageClaude, "on");
    expect(await filesIn(join(skillsFolder, "pdf-tools"))).toEqual({
      ...pdfToolsFiles,
      "new.md": "new",
    });
  });

  it("deletes only the copies Loadout put there unchanged", async () => {
    await sandbox.enableTargets("claude-code");
    for (const name of ["alpha", "beta", "gamma"])
      await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), [
        "claude-code",
      ]);
    for (const name of ["beta", "gamma"])
      await sandbox.seedTargetFolder("claude-code", name, { mine: "mine" });
    await sandbox.seedTargetFolder("claude-code", "notes", slidesFiles);
    const { user } = await openAiTools();
    const dialog = await askToStop(user);
    expect(dialog).toHaveAccessibleDescription(
      "Loadout put 3 Skills in Claude Code. What should happen to them?"
    );
    await user.click(
      within(dialog).getByRole("button", {
        name: /^Delete them from Claude Code/,
      })
    );
    await expectToast(
      "Loadout stopped managing Skills for Claude Code and deleted 1 Skill there. beta and gamma were edited there, so Loadout left them in place."
    );
    await waitForSwitch(manageClaude, "off");
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["beta", "gamma", "notes"]);
    expect(
      (await readdir(join(sandbox.dataDir, "library"))).toSorted()
    ).toEqual(["alpha", "beta", "gamma"]);
  });

  it("explains a failed clean-up and lets the user leave the files instead", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const { user } = await openAiTools({
      ...sandbox.launchEngine(),
      removeManagedSkillsFromTarget: () =>
        Promise.reject(new Error("the folder is locked")),
    });
    let dialog = await askToStop(user);
    await user.click(
      within(dialog).getByRole("button", { name: /^Delete it/ })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't stop managing Skills for Claude Code: the folder is locked"
    );
    const manage = screen.getByRole("switch", { name: manageClaude });
    expect(manage).toHaveFocus();
    expect(manage).toBeChecked();
    dialog = await askToStop(user);
    await user.click(within(dialog).getByRole("button", { name: /^Leave it/ }));
    await waitForSwitch(manageClaude, "off");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("still asks when a Skill arrived after Settings opened", async () => {
    await sandbox.enableTargets("claude-code");
    const { user } = await openAiTools();
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const dialog = await askToStop(user);
    expect(dialog).toHaveAccessibleDescription(
      "Loadout put 1 Skill in Claude Code. What should happen to it?"
    );
    await user.keyboard("{Escape}");
    expect(screen.getByRole("switch", { name: manageClaude })).toBeChecked();
  });

  it("doesn't ask about Skills that are gone by the time it would", async () => {
    await sandbox.enableTargets("claude-code");
    const engine = sandbox.launchEngine();
    let gone = false;
    const { user } = await openAiTools({
      ...engine,
      async setTargetEnabled(...change) {
        const target = await engine.setTargetEnabled(...change);
        if (!gone)
          await removePath(sandbox.skillFolderIn("claude-code", "pdf-tools"));
        gone = true;
        return target;
      },
    });
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await user.click(screen.getByRole("switch", { name: manageClaude }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't save your choice for Claude Code: Its Skills changed at the same time. Try again."
    );
    expect(gone).toBe(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await user.click(screen.getByRole("switch", { name: manageClaude }));
    await waitForSwitch(manageClaude, "off");
  });

  it("refuses to delete a Skill that arrived while it asked", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    const engine = sandbox.launchEngine();
    const arriving = gate();
    const { user } = await openAiTools({
      ...engine,
      async installSkills(requests) {
        await arriving.waiting;
        return engine.installSkills(requests);
      },
    });
    await user.click(tab("Library"));
    await findSkills(user, "acme/slides");
    await user.click(await screen.findByRole("checkbox", { name: /^slides/ }));
    await user.click(screen.getByRole("checkbox", { name: "Claude Code" }));
    await user.click(await findAddButton());
    await user.click(tab("Settings"));
    const dialog = await askToStop(user);
    arriving.release();
    // The Library behind the dialog has it now.
    await screen.findByRole("button", {
      name: /^All Skills.*2$/,
      hidden: true,
    });
    expect(dialog).toHaveAccessibleDescription(
      "Loadout put 1 Skill in Claude Code. What should happen to it?"
    );
    await user.click(
      within(dialog).getByRole("button", { name: /^Delete it/ })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The Skills in Claude Code changed while you were deciding."
    );
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["pdf-tools", "slides"]);
  });

  it("refuses to delete more than the user was told about", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const { user } = await openAiTools();
    let dialog = await askToStop(user);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    await user.click(
      within(dialog).getByRole("button", { name: /^Delete it/ })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The Skills in Claude Code changed while you were deciding."
    );
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["pdf-tools", "slides"]);
    dialog = await askToStop(user);
    expect(dialog).toHaveAccessibleDescription(/put 2 Skills in/);
    await user.click(
      within(dialog).getByRole("button", { name: /^Delete them/ })
    );
    await expectToast(
      "Loadout stopped managing Skills for Claude Code and deleted 2 Skills there."
    );
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
  });

  it.each([
    ["a Windows notification", "updates", "Updates"],
    ["a tray shortcut", "library", "All Skills"],
  ] as const)(
    "waits for the answer before following %s",
    async (_, destination, name) => {
      await sandbox.enableTargets("claude-code");
      await sandbox.installSkill("acme/tools", pdfToolsFiles, ["claude-code"]);
      const { user, navigate } = await openAiTools();
      const dialog = await askToStop(user);
      navigate(destination);
      await new Promise((resolve) => setTimeout(resolve));
      expect(dialog).toBeVisible();
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await vi.waitFor(() =>
        expect(screen.getByRole("heading", { name })).toHaveFocus()
      );
    }
  );
});

describe("paused AI tools", () => {
  it("explains two tools sharing one folder, then restores them once it's settled", async () => {
    const claudeDir = join(sandbox.homeDir, ".claude");
    const sharedFolder = join(claudeDir, "skills");
    await sandbox.enableTargets("claude-code");
    const { tools, unmount } = await openAiTools(
      sandbox.launchEngineWithEnv({ OPENCODE_CONFIG_DIR: claudeDir })
    );
    const claude = tools.getByRole("listitem", { name: "Claude Code" });
    const openCode = tools.getByRole("listitem", { name: "OpenCode" });
    for (const [row, names] of [
      [claude, "Claude Code and OpenCode"],
      [openCode, "OpenCode and Claude Code"],
    ] as const) {
      expect(within(row).getByText("Paused")).toBeVisible();
      expect(row).toHaveTextContent(
        `${names} both use ${sharedFolder}, so Loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR, then restart Loadout. Loadout will automatically apply your saved choices for both AI tools.`
      );
      expect(within(row).queryByRole("switch")).toBeNull();
    }
    unmount();
    await openAiTools();
    expect(screen.queryByText("Paused")).toBeNull();
    expect(screen.getByRole("switch", { name: manageClaude })).toBeChecked();
  });

  it("explains nested folders with their full paths, even for tools that aren't installed", async () => {
    const outer = join(sandbox.homeDir, ".claude", "skills");
    const middle = join(outer, ".gemini", "skills");
    await sandbox.installAiTool("cursor");
    const { tools } = await openAiTools(
      sandbox.launchEngineWithEnv({
        GEMINI_CLI_HOME: outer,
        OPENCODE_CONFIG_DIR: middle,
      })
    );
    const row = tools.getByRole("listitem", { name: "Gemini CLI" });
    expect(row).toHaveTextContent(
      `OpenCode's Skills Folder is inside Gemini CLI's (${middle}); Gemini CLI's Skills Folder is inside Claude Code's (${outer})`
    );
    expect(within(row).getByText(middle, { selector: "code" })).toBeVisible();
    expect(within(row).getByText(outer, { selector: "code" })).toBeVisible();
    expect(within(row).queryByRole("button")).toBeNull();
    // It still comes after the one that is, like any other that isn't.
    expect(within(row).getByText("Not installed")).toBeVisible();
    expect(tools.getAllByText("Not installed")).toHaveLength(7);
    expect(
      tools.getAllByRole("listitem").map((item) => item.ariaLabel)[0]
    ).toBe("Cursor");
  });

  it("says so when no supported AI tool is installed", async () => {
    const { tools } = await openAiTools();
    expect(
      tools.getByText("No supported AI tools were found on this computer.")
    ).toBeVisible();
    expect(tools.queryByText(/ on$/)).toBeNull();
  });
});
