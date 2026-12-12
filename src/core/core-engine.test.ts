import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCoreEngine, type HostEnvironment, type Target } from "./index";

let sandboxDir: string;
let homeDir: string;
let dataDir: string;

beforeEach(async () => {
  sandboxDir = await mkdtemp(join(tmpdir(), "loadout-core-"));
  homeDir = join(sandboxDir, "home");
  dataDir = join(sandboxDir, "data");
  await mkdir(homeDir);
});

afterEach(async () => {
  await rm(sandboxDir, { recursive: true, force: true });
});

function localHost(): HostEnvironment {
  return { platform: process.platform, homeDir, env: {} };
}

function findTarget(targets: Target[], id: string): Target | undefined {
  return targets.find((target) => target.id === id);
}

async function skillsDirsById(
  host: HostEnvironment
): Promise<Record<string, string>> {
  const targets = await createCoreEngine({ dataDir, host }).listTargets();
  return Object.fromEntries(
    targets.map((target) => [target.id, target.skillsDir])
  );
}

describe("built-in Target path resolution", () => {
  it("resolves global skills directories on Linux", async () => {
    const host: HostEnvironment = {
      platform: "linux",
      homeDir: "/home/ada",
      env: {},
    };

    expect(await skillsDirsById(host)).toEqual({
      "claude-code": "/home/ada/.claude/skills",
      codex: "/home/ada/.agents/skills",
      cursor: "/home/ada/.cursor/skills",
      "github-copilot": "/home/ada/.copilot/skills",
      "gemini-cli": "/home/ada/.gemini/skills",
      antigravity: "/home/ada/.gemini/config/skills",
      devin: "/home/ada/.config/devin/skills",
      opencode: "/home/ada/.config/opencode/skills",
    });
  });

  it("resolves global skills directories on macOS", async () => {
    const host: HostEnvironment = {
      platform: "darwin",
      homeDir: "/Users/ada",
      env: {},
    };

    expect(await skillsDirsById(host)).toEqual({
      "claude-code": "/Users/ada/.claude/skills",
      codex: "/Users/ada/.agents/skills",
      cursor: "/Users/ada/.cursor/skills",
      "github-copilot": "/Users/ada/.copilot/skills",
      "gemini-cli": "/Users/ada/.gemini/skills",
      antigravity: "/Users/ada/.gemini/config/skills",
      devin: "/Users/ada/.config/devin/skills",
      opencode: "/Users/ada/.config/opencode/skills",
    });
  });

  it("resolves global skills directories on Windows, including the %APPDATA% and XDG-style divergences", async () => {
    const host: HostEnvironment = {
      platform: "win32",
      homeDir: "C:\\Users\\ada",
      env: { APPDATA: "C:\\Users\\ada\\AppData\\Roaming" },
    };

    expect(await skillsDirsById(host)).toEqual({
      "claude-code": "C:\\Users\\ada\\.claude\\skills",
      codex: "C:\\Users\\ada\\.agents\\skills",
      cursor: "C:\\Users\\ada\\.cursor\\skills",
      "github-copilot": "C:\\Users\\ada\\.copilot\\skills",
      "gemini-cli": "C:\\Users\\ada\\.gemini\\skills",
      antigravity: "C:\\Users\\ada\\.gemini\\config\\skills",
      devin: "C:\\Users\\ada\\AppData\\Roaming\\devin\\skills",
      opencode: "C:\\Users\\ada\\.config\\opencode\\skills",
    });
  });

  it("honours AI tool config directory overrides from the environment", async () => {
    const host: HostEnvironment = {
      platform: "linux",
      homeDir: "/home/ada",
      env: {
        CLAUDE_CONFIG_DIR: "/opt/claude",
        GEMINI_CLI_HOME: "/srv/gemini",
        XDG_CONFIG_HOME: "/home/ada/.xdg",
      },
    };

    expect(await skillsDirsById(host)).toMatchObject({
      "claude-code": "/opt/claude/skills",
      "gemini-cli": "/srv/gemini/.gemini/skills",
      opencode: "/home/ada/.xdg/opencode/skills",
    });
  });

  it("prefers $OPENCODE_CONFIG_DIR over $XDG_CONFIG_HOME for OpenCode", async () => {
    const host: HostEnvironment = {
      platform: "linux",
      homeDir: "/home/ada",
      env: {
        XDG_CONFIG_HOME: "/home/ada/.xdg",
        OPENCODE_CONFIG_DIR: "/srv/opencode",
      },
    };

    expect(await skillsDirsById(host)).toMatchObject({
      opencode: "/srv/opencode/skills",
    });
  });

  it("falls back to the default roaming AppData directory on Windows when %APPDATA% is unset", async () => {
    const host: HostEnvironment = {
      platform: "win32",
      homeDir: "C:\\Users\\ada",
      env: {},
    };

    expect(await skillsDirsById(host)).toMatchObject({
      devin: "C:\\Users\\ada\\AppData\\Roaming\\devin\\skills",
    });
  });
});

describe("built-in Target auto-detection", () => {
  it("detects a built-in Target whose AI tool config directory exists, leaving it disabled until enabled by the user", async () => {
    await mkdir(join(homeDir, ".claude"));
    const engine = createCoreEngine({ dataDir, host: localHost() });

    const targets = await engine.listTargets();

    expect(findTarget(targets, "claude-code")).toEqual({
      id: "claude-code",
      name: "Claude Code",
      skillsDir: join(homeDir, ".claude", "skills"),
      detected: true,
      enabled: false,
    });
  });

  it("lists a supported AI tool that is not installed as an undetected disabled Target", async () => {
    const engine = createCoreEngine({ dataDir, host: localHost() });

    expect(findTarget(await engine.listTargets(), "cursor")).toMatchObject({
      detected: false,
      enabled: false,
    });
  });

  it("includes a shared-folder note on OpenAI Codex explaining that other AI tools also read ~/.agents/skills", async () => {
    const engine = createCoreEngine({ dataDir, host: localHost() });

    expect(findTarget(await engine.listTargets(), "codex")).toMatchObject({
      sharedSkillsNote:
        "Also read by Cursor, GitHub Copilot, Gemini CLI, Devin / Windsurf, and OpenCode.",
    });
  });

  it.each(["windsurf", "windsurf-next", "windsurf-insiders"])(
    "detects Devin / Windsurf from its %s release channel config directory",
    async (channel) => {
      await mkdir(join(homeDir, ".codeium", channel), { recursive: true });
      const engine = createCoreEngine({ dataDir, host: localHost() });

      expect(findTarget(await engine.listTargets(), "devin")).toMatchObject({
        detected: true,
        enabled: false,
      });
    }
  );

  it("detects OpenAI Codex from a relocated $CODEX_HOME", async () => {
    const codexHome = join(sandboxDir, "codex-home");
    await mkdir(codexHome);
    const engine = createCoreEngine({
      dataDir,
      host: { ...localHost(), env: { CODEX_HOME: codexHome } },
    });

    expect(findTarget(await engine.listTargets(), "codex")).toMatchObject({
      detected: true,
      enabled: false,
    });
  });

  it("detects Cursor from Grok Build ~/.grok directory", async () => {
    await mkdir(join(homeDir, ".grok"));
    const engine = createCoreEngine({ dataDir, host: localHost() });

    expect(findTarget(await engine.listTargets(), "cursor")).toMatchObject({
      detected: true,
      enabled: false,
    });
  });

  it("does not falsely detect Gemini CLI when only Google Antigravity namespaces or shared ~/.gemini files exist", async () => {
    await mkdir(join(homeDir, ".gemini", "config", "skills"), {
      recursive: true,
    });
    await mkdir(join(homeDir, ".gemini", "antigravity"), { recursive: true });
    await mkdir(join(homeDir, ".gemini", "skills"), { recursive: true });
    await writeFile(
      join(homeDir, ".gemini", "GEMINI.md"),
      "# shared rules",
      "utf8"
    );
    const engine = createCoreEngine({ dataDir, host: localHost() });

    const targets = await engine.listTargets();

    expect(findTarget(targets, "antigravity")).toMatchObject({
      detected: true,
      enabled: false,
    });
    expect(findTarget(targets, "gemini-cli")).toMatchObject({
      detected: false,
      enabled: false,
    });
  });

  it.each(["projects.json", "settings.json", "tmp", "history", "extensions"])(
    "detects Gemini CLI from its exclusive ~/.gemini/%s marker",
    async (marker) => {
      await mkdir(join(homeDir, ".gemini"), { recursive: true });
      const markerPath = join(homeDir, ".gemini", marker);
      if (marker.includes(".")) {
        await writeFile(markerPath, "{}", "utf8");
      } else {
        await mkdir(markerPath);
      }
      const engine = createCoreEngine({ dataDir, host: localHost() });

      const targets = await engine.listTargets();

      expect(findTarget(targets, "gemini-cli")).toMatchObject({
        detected: true,
        enabled: false,
      });
      expect(findTarget(targets, "antigravity")).toMatchObject({
        detected: false,
        enabled: false,
      });
    }
  );

  it.each(["antigravity-ide", "bin"])(
    "detects Google Antigravity from ~/.gemini/%s",
    async (namespace) => {
      await mkdir(join(homeDir, ".gemini", namespace), { recursive: true });
      const engine = createCoreEngine({ dataDir, host: localHost() });

      expect(
        findTarget(await engine.listTargets(), "antigravity")
      ).toMatchObject({
        detected: true,
        enabled: false,
      });
    }
  );

  it("updates detected Targets when an AI tool is installed later without auto-enabling it", async () => {
    const engine = createCoreEngine({ dataDir, host: localHost() });
    await engine.listTargets();
    await mkdir(join(homeDir, ".cursor"));

    const relaunched = createCoreEngine({ dataDir, host: localHost() });

    expect(findTarget(await relaunched.listTargets(), "cursor")).toMatchObject({
      detected: true,
      enabled: false,
    });
  });
});

describe("enabling and disabling Targets", () => {
  it("remembers a detected Target the user enabled and later disabled across restarts", async () => {
    await mkdir(join(homeDir, ".claude"));
    const engine = createCoreEngine({ dataDir, host: localHost() });

    const enabled = await engine.setTargetEnabled("claude-code", true);
    expect(enabled).toMatchObject({
      id: "claude-code",
      detected: true,
      enabled: true,
    });

    const afterEnableRestart = createCoreEngine({ dataDir, host: localHost() });
    expect(
      findTarget(await afterEnableRestart.listTargets(), "claude-code")
    ).toMatchObject({
      detected: true,
      enabled: true,
    });

    await afterEnableRestart.setTargetEnabled("claude-code", false);
    const afterDisableRestart = createCoreEngine({
      dataDir,
      host: localHost(),
    });
    expect(
      findTarget(await afterDisableRestart.listTargets(), "claude-code")
    ).toMatchObject({
      detected: true,
      enabled: false,
    });
  });

  it("treats a previously enabled built-in Target as disabled when its AI tool directory disappears", async () => {
    await mkdir(join(homeDir, ".claude"));
    await createCoreEngine({ dataDir, host: localHost() }).setTargetEnabled(
      "claude-code",
      true
    );
    await rm(join(homeDir, ".claude"), { recursive: true });

    const relaunched = createCoreEngine({ dataDir, host: localHost() });

    expect(
      findTarget(await relaunched.listTargets(), "claude-code")
    ).toMatchObject({
      detected: false,
      enabled: false,
    });
  });

  it("rejects enabling an undetected built-in Target", async () => {
    const engine = createCoreEngine({ dataDir, host: localHost() });

    await expect(engine.setTargetEnabled("opencode", true)).rejects.toThrow(
      "Cannot enable undetected Target: OpenCode"
    );
  });

  it("keeps every choice when the user enables several detected Targets at once", async () => {
    await mkdir(join(homeDir, ".cursor"));
    await mkdir(join(homeDir, ".codex"));
    await mkdir(join(homeDir, ".copilot"));
    const engine = createCoreEngine({ dataDir, host: localHost() });

    await Promise.all([
      engine.setTargetEnabled("cursor", true),
      engine.setTargetEnabled("codex", true),
      engine.setTargetEnabled("github-copilot", true),
    ]);
    const restarted = await createCoreEngine({
      dataDir,
      host: localHost(),
    }).listTargets();

    expect(
      restarted.filter((target) => target.enabled).map((target) => target.id)
    ).toEqual(["codex", "cursor", "github-copilot"]);
  });

  it("rejects enabling a Target loadout does not know about", async () => {
    const engine = createCoreEngine({ dataDir, host: localHost() });

    await expect(engine.setTargetEnabled("not-a-tool", true)).rejects.toThrow(
      "Unknown Target: not-a-tool"
    );
  });
});
