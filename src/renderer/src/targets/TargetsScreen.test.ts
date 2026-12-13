import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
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
    await mkdir(join(sandbox.homeDir, ".claude"));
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
    await mkdir(join(sandbox.homeDir, ".claude"));
    const user = userEvent.setup();
    const { unmount } = await openTargetsScreen();

    const claudeCodeSwitch = await screen.findByRole("switch", {
      name: "Enable Claude Code",
    });
    expect(claudeCodeSwitch).not.toBeChecked();
    await user.click(claudeCodeSwitch);
    expect(await screen.findByText("Claude Code is now enabled.")).toHaveRole(
      "status"
    );
    expect(claudeCodeSwitch).toBeChecked();
    unmount();
    await openTargetsScreen();

    expect(
      await screen.findByRole("switch", { name: "Enable Claude Code" })
    ).toBeChecked();
  });

  it("leaves the switch as it was and explains why when a choice cannot be saved", async () => {
    await mkdir(join(sandbox.homeDir, ".claude"));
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
});
