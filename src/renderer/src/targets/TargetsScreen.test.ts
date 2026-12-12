import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { render, screen, within } from "@testing-library/vue";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCoreEngine, type CoreEngine } from "../../../core";
import App from "../App.vue";
import { loadoutBridgeKey } from "../loadout-bridge";

let sandboxDir: string;
let homeDir: string;
let dataDir: string;

beforeEach(async () => {
  sandboxDir = await mkdtemp(join(tmpdir(), "loadout-renderer-"));
  homeDir = join(sandboxDir, "home");
  dataDir = join(sandboxDir, "data");
  await mkdir(homeDir);
});

afterEach(async () => {
  await rm(sandboxDir, { recursive: true, force: true });
});

function launchEngine(): CoreEngine {
  return createCoreEngine({
    dataDir,
    host: { platform: process.platform, homeDir, env: {} },
  });
}

function renderLoadout(bridge = launchEngine()) {
  return render(App, {
    global: { provide: { [loadoutBridgeKey as symbol]: bridge } },
  });
}

describe("Targets screen", () => {
  it("lists detected AI tools separately from read-only undetected tools, with their skills folders", async () => {
    await mkdir(join(homeDir, ".claude"));
    await mkdir(join(homeDir, ".codex"));

    renderLoadout();

    const detected = await screen.findByRole("region", {
      name: "Detected on this computer",
    });
    const others = screen.getByRole("region", {
      name: "Other supported AI tools",
    });
    expect(within(detected).getByText("Claude Code")).toBeInTheDocument();
    expect(
      within(detected).getByText(join(homeDir, ".claude", "skills"))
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
    await mkdir(join(homeDir, ".claude"));
    const user = userEvent.setup();
    const { unmount } = renderLoadout();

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
    renderLoadout();

    expect(
      await screen.findByRole("switch", { name: "Enable Claude Code" })
    ).toBeChecked();
  });

  it("leaves the switch as it was and explains why when a choice cannot be saved", async () => {
    await mkdir(join(homeDir, ".claude"));
    const engine = launchEngine();
    const user = userEvent.setup();
    renderLoadout({
      listTargets: () => engine.listTargets(),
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
    const engine = launchEngine();
    renderLoadout({
      listTargets: () => Promise.reject(new Error("permission denied")),
      setTargetEnabled: (targetId, enabled) =>
        engine.setTargetEnabled(targetId, enabled),
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't look for AI tools on this computer: permission denied"
    );
    expect(
      screen.queryByText("Looking for AI tools on this computer…")
    ).not.toBeInTheDocument();
  });
});
