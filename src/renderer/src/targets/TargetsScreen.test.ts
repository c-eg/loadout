import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { waitForSwitch } from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();

async function openTargetsScreen(bridge = sandbox.launchEngine()) {
  const rendered = renderLoadout(bridge);
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Targets" }));
  return rendered;
}

describe("Targets screen", () => {
  it("lists detected AI tools separately from read-only undetected tools, with their skills folders", async () => {
    await sandbox.installAiTool("claude-code");
    await mkdir(join(sandbox.homeDir, ".codex"));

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
      within(detected).getByRole("switch", { name: "Enable Claude Code" })
    ).not.toBeChecked();
    expect(
      within(detected).getByText(
        "Also read by Cursor, GitHub Copilot, Gemini CLI, Devin / Windsurf, and OpenCode."
      )
    ).toBeInTheDocument();
    expect(within(others).getByText("Cursor")).toBeInTheDocument();
    expect(within(others).queryByRole("switch")).not.toBeInTheDocument();
    expect(within(others).queryByText("Claude Code")).not.toBeInTheDocument();
  });

  it("enables a detected Target and keeps it enabled after loadout restarts", async () => {
    await sandbox.installAiTool("claude-code");
    const user = userEvent.setup();
    const { unmount } = await openTargetsScreen();

    const claudeCodeSwitch = await screen.findByRole("switch", {
      name: "Enable Claude Code",
    });
    expect(claudeCodeSwitch).not.toBeChecked();
    await user.click(claudeCodeSwitch);
    await waitForSwitch(document.body, "Enable Claude Code", "on");
    unmount();
    await openTargetsScreen();

    expect(
      await screen.findByRole("switch", { name: "Enable Claude Code" })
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
      name: "Enable Claude Code",
    });
    await user.click(claudeCodeSwitch);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't save your choice for Claude Code: the disk is full"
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
      name: "Enable Claude Code",
    });
    await user.click(claudeCodeSwitch);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "the disk is full"
    );

    await user.click(claudeCodeSwitch);

    await waitForSwitch(document.body, "Enable Claude Code", "on");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains why when loadout cannot look for AI tools", async () => {
    await openTargetsScreen({
      ...sandbox.launchEngine(),
      listTargets: () => Promise.reject(new Error("permission denied")),
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't look for AI tools on this computer: permission denied"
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
      within(claudeRow).getByText(
        `Claude Code and OpenCode both use ${sharedFolder}, so loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR, then restart loadout - both Targets will resume automatically with your saved choices.`
      )
    ).toBeInTheDocument();
    expect(within(claudeRow).queryByRole("switch")).not.toBeInTheDocument();
    expect(within(claudeRow).queryByRole("button")).not.toBeInTheDocument();

    expect(within(opencodeRow).getByText("Paused")).toBeInTheDocument();
    expect(
      within(opencodeRow).getByText(
        `OpenCode and Claude Code both use ${sharedFolder}, so loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR, then restart loadout - both Targets will resume automatically with your saved choices.`
      )
    ).toBeInTheDocument();
    expect(within(opencodeRow).queryByRole("switch")).not.toBeInTheDocument();
    expect(within(opencodeRow).queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows both built-in Targets as paused when one Skills Folder sits inside another, even when undetected", async () => {
    const outerFolder = join(sandbox.homeDir, ".claude", "skills");
    await openTargetsScreen(
      sandbox.launchEngineWithEnv({ OPENCODE_CONFIG_DIR: outerFolder })
    );

    const others = await screen.findByRole("region", {
      name: "Other supported AI tools",
    });
    const claudeRow = within(others).getByRole("listitem", {
      name: "Claude Code",
    });
    const opencodeRow = within(others).getByRole("listitem", {
      name: "OpenCode",
    });

    for (const row of [claudeRow, opencodeRow]) {
      expect(within(row).getByText("Paused")).toBeInTheDocument();
      expect(
        within(row).getByText(
          `OpenCode's Skills Folder is inside Claude Code's (${outerFolder}), so loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR, then restart loadout - both Targets will resume automatically with your saved choices.`
        )
      ).toBeInTheDocument();
      expect(within(row).queryByRole("switch")).not.toBeInTheDocument();
      expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    }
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
        name: "Enable Claude Code",
      })
    ).toBeChecked();
  });
});
