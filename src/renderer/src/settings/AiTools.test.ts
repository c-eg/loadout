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
  findPlace,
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
  it("shows each installed AI tool with its logo and names the rest", async () => {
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
    expect(tools.queryByText(/supported tool/)).toBeNull();
  });

  it("says what each one has and lists the ones that aren't installed", async () => {
    await sandbox.enableTargets("cursor", "codex");
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    const { user, tools } = await openAiTools();
    const row = (name: string) => within(tools.getByRole("listitem", { name }));
    expect(row("Cursor").getByText("1 Skill")).toBeVisible();
    expect(row("OpenAI Codex").getByText("No Skills yet")).toBeVisible();
    expect(
      row("Claude Code").getByText("Found on this computer")
    ).toBeVisible();
    expect(tools.getByText("2 of 3 on")).toBeVisible();
    expect(
      tools.getByText("5 more supported tools aren’t installed")
    ).toBeVisible();
    expect(tools.getByText("Gemini CLI")).not.toBeVisible();

    await user.click(tools.getByRole("switch", { name: manageClaude }));
    await waitForSwitch(manageClaude, "on");
    expect(tools.getByText("3 of 3 on")).toBeVisible();

    await sandbox.hideAiTool("cursor");
    await fireEvent.focus(window);
    await vi.waitFor(() =>
      expect(tools.queryByRole("listitem", { name: "Cursor" })).toBeNull()
    );
    expect(
      tools.getByText("6 more supported tools aren’t installed")
    ).toBeVisible();
  });

  it("lists each AI tool that isn't installed with its logo", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.installAiTool("codex");
    const { user, tools } = await openAiTools();
    await user.click(
      tools.getByText("6 more supported tools aren’t installed")
    );
    const rows = within(tools.getByRole("group")).getAllByRole("listitem");
    expect(
      rows.map((row) => [
        row.textContent?.trim(),
        within(row).getByAltText("").getAttribute("src"),
      ])
    ).toEqual([
      ["Cursor", cursorLogo],
      ["GitHub Copilot", copilotLogo],
      ["Gemini CLI", geminiLogo],
      ["Google Antigravity", antigravityLogo],
      ["Devin / Windsurf", devinLogo],
      ["OpenCode", opencodeLogo],
    ]);
    for (const row of rows) expect(row).toBeVisible();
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

  it("offers to choose Skills for an AI tool that has none", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installAiTool("codex");
    await sandbox.installSkill("acme/tools", pdfToolsFiles, ["cursor"]);
    const { user } = await openAiTools();
    const choose = screen.getAllByRole("button", { name: /^Choose Skills/ });
    expect(choose).toHaveLength(1);
    await user.click(choose[0]!);
    expect(tab("Library")).toHaveAttribute("aria-current", "page");
    expect(await findPlace("Claude Code")).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(
      screen.getByRole("heading", {
        name: "Which Skills should Claude Code get?",
      })
    ).toBeVisible();
  });

  it("opens an AI tool's folder even while it is off, without creating it", async () => {
    await sandbox.installAiTool("cursor");
    const { user } = await openAiTools();
    const open = screen.getByRole("button", { name: "Open folder for Cursor" });
    expect(open).toHaveAccessibleDescription(sandbox.skillsFolderOf("cursor"));
    await user.click(open);
    await expectToast(
      "Loadout couldn't open the Cursor Skills Folder: The folder doesn't exist yet."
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
    expect(
      tools.getByText("5 more supported tools aren’t installed")
    ).toBeVisible();
  });

  it("says so when no supported AI tool is installed", async () => {
    const { tools } = await openAiTools();
    expect(
      tools.getByText("No supported AI tools were found on this computer.")
    ).toBeVisible();
    expect(tools.queryByText(/ on$/)).toBeNull();
  });
});

async function savedChoice() {
  const targets = await sandbox.launchEngine().listTargets();
  return targets.find(({ id }) => id === "cursor")?.skillChoice;
}

describe("what happens to new Skills", () => {
  const cursor = "New Skills in Cursor";

  async function openWithTwoRepositories(engine?: CoreEngine) {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    await sandbox.installSkill("studio/slides", slidesFiles, []);
    const page = await openAiTools(engine);
    const region = within(screen.getByRole("region", { name: "New Skills" }));
    return {
      ...page,
      region,
      select: region.getByRole("combobox", { name: cursor }),
    };
  }

  it("is up to the user until they say otherwise, without touching other Skills", async () => {
    const { user, region, select } = await openWithTwoRepositories();
    expect(region.getAllByRole("combobox")).toHaveLength(2);
    expect(select).toHaveDisplayValue("Let me choose");
    const messages = observeAnnouncements();
    await user.selectOptions(select, "Turn on");
    await vi.waitFor(() => expect(select).toHaveDisplayValue("Turn on"));
    expect(await savedChoice()).toEqual({ kind: "every" });
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "pdf-tools",
    ]);
    await vi.waitFor(() =>
      expect(messages).toEqual(["Saved your choice for Cursor."])
    );
    expect(select).toHaveFocus();
  });

  it("can follow some repositories only", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.launchEngine().saveSkillChoice("cursor", { kind: "every" });
    const { user, region, select } = await openWithTwoRepositories();
    expect(region.queryByRole("checkbox")).toBeNull();
    await user.selectOptions(select, "Turn on from some repositories");
    const list = within(
      await region.findByRole("group", { name: "Repositories for Cursor" })
    );
    expect(list.queryByRole("checkbox", { checked: true })).toBeNull();
    expect(region.getByText("Tick at least one repository.")).toBeVisible();
    // Until one is ticked, nothing turns on by itself.
    await vi.waitFor(async () =>
      expect(await savedChoice()).toEqual({ kind: "picked" })
    );

    const acme = list.getByRole("checkbox", { name: /^acme/ });
    await user.click(acme);
    await vi.waitFor(() => expect(acme).toBeChecked());
    expect(await savedChoice()).toEqual({
      kind: "repositories",
      repositories: ["acme/pdf-tools"],
    });
    expect(region.queryByText("Tick at least one repository.")).toBeNull();

    await user.click(acme);
    await vi.waitFor(() => expect(acme).not.toBeChecked());
    expect(await savedChoice()).toEqual({ kind: "picked" });
    expect(list.getByRole("checkbox", { name: /^studio/ })).toBeVisible();
    await user.click(tab("Library"));
    await user.click(tab("Settings"));
    expect(select).toHaveDisplayValue("Let me choose");
    expect(region.queryByRole("checkbox")).toBeNull();
  });

  it("keeps a repository that has no Skills in the Library now", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.launchEngine().saveSkillChoice("cursor", {
      kind: "repositories",
      repositories: ["gone/skills"],
    });
    const { region, select } = await openWithTwoRepositories();
    expect(select).toHaveDisplayValue("Turn on from some repositories");
    expect(
      region.getByRole("checkbox", { name: /^gone\/skills/ })
    ).toBeChecked();
  });

  it("puts the choice back and explains when it can't be saved", async () => {
    const { user, select } = await openWithTwoRepositories({
      ...sandbox.launchEngine(),
      saveSkillChoice: () => Promise.reject(new Error("the disk is full")),
    });
    await user.selectOptions(select, "Turn on");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't save your choice for Cursor: the disk is full"
    );
    expect(select).toHaveDisplayValue("Let me choose");
  });

  it("isn't there until Loadout manages an AI tool", async () => {
    await sandbox.installAiTool("cursor");
    await openAiTools();
    expect(screen.queryByRole("region", { name: "New Skills" })).toBeNull();
  });
});
