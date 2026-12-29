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
import { fireEvent, screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import { pdfToolsFiles } from "../../../core/testing/skill-fixtures";
import { expectToast, waitForSwitch } from "../testing/loadout-queries";
import { aiToolsSteps, manageClaude } from "../testing/ai-tools";

const sandbox = useCoreSandbox();
const { openAiTools } = aiToolsSteps(sandbox);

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
    ]) {
      await mkdir(join(sandbox.homeDir, folder), { recursive: true });
    }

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

    function row(name: string) {
      return within(tools.getByRole("listitem", { name }));
    }

    for (const name of ["Cursor", "OpenAI Codex", "Claude Code"]) {
      expect(tools.getByRole("listitem", { name })).toHaveTextContent(
        new RegExp(`^${name}\\s*Open folder$`)
      );
    }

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
        if (readable) {
          return engine.getLibraryOverview();
        }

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
