import {
  mkdir,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { assert, describe, expect, it } from "vitest";
import type {
  CustomTarget,
  HostEnvironment,
  NewCustomTarget,
  Target,
} from "./index";
import { useCoreSandbox } from "./testing/core-sandbox";

const sandbox = useCoreSandbox();

function findTarget(targets: Target[], id: string): Target | undefined {
  return targets.find((target) => target.id === id);
}

async function skillsDirsById(
  host: HostEnvironment
): Promise<Record<string, string>> {
  const targets = await sandbox.launchEngine(host).listTargets();
  return Object.fromEntries(
    targets.map((target) => [target.id, target.skillsDir])
  );
}

function customTargets(targets: Target[]): CustomTarget[] {
  return targets.filter((target) => target.kind === "custom");
}

async function createFolderWithSkill(...segments: string[]): Promise<string> {
  const folder = await sandbox.createFolder(...segments);
  await mkdir(join(folder, "code-review"));
  await writeFile(
    join(folder, "code-review", "SKILL.md"),
    "---\nname: code-review\ndescription: Reviews code.\n---\n",
    "utf8"
  );
  return folder;
}

async function readFilesIn(folder: string): Promise<Record<string, string>> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  return Object.fromEntries(
    await Promise.all(
      files.map(async (file) => [
        relative(folder, file),
        await readFile(file, "utf8"),
      ])
    )
  );
}

async function addCustomTargetOrFail(
  details: NewCustomTarget
): Promise<CustomTarget> {
  const result = await sandbox.launchEngine().addCustomTarget(details);
  assert(result.status === "added", `${details.name} was not added`);
  return result.target;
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
    await mkdir(join(sandbox.homeDir, ".claude"));
    const engine = sandbox.launchEngine();

    const targets = await engine.listTargets();

    expect(findTarget(targets, "claude-code")).toEqual({
      kind: "built-in",
      id: "claude-code",
      name: "Claude Code",
      skillsDir: join(sandbox.homeDir, ".claude", "skills"),
      detected: true,
      enabled: false,
    });
  });

  it("lists a supported AI tool that is not installed as an undetected disabled Target", async () => {
    const engine = sandbox.launchEngine();

    expect(findTarget(await engine.listTargets(), "cursor")).toMatchObject({
      detected: false,
      enabled: false,
    });
  });

  it("includes a shared-folder note on OpenAI Codex explaining that other AI tools also read ~/.agents/skills", async () => {
    const engine = sandbox.launchEngine();

    expect(findTarget(await engine.listTargets(), "codex")).toMatchObject({
      sharedSkillsNote:
        "Also read by Cursor, GitHub Copilot, Gemini CLI, Devin / Windsurf, and OpenCode.",
    });
  });

  it.each(["windsurf", "windsurf-next", "windsurf-insiders"])(
    "detects Devin / Windsurf from its %s release channel config directory",
    async (channel) => {
      await mkdir(join(sandbox.homeDir, ".codeium", channel), {
        recursive: true,
      });
      const engine = sandbox.launchEngine();

      expect(findTarget(await engine.listTargets(), "devin")).toMatchObject({
        detected: true,
        enabled: false,
      });
    }
  );

  it("detects OpenAI Codex from a relocated $CODEX_HOME", async () => {
    const codexHome = join(sandbox.rootDir, "codex-home");
    await mkdir(codexHome);
    const engine = sandbox.launchEngine({
      ...sandbox.localHost(),
      env: { CODEX_HOME: codexHome },
    });

    expect(findTarget(await engine.listTargets(), "codex")).toMatchObject({
      detected: true,
      enabled: false,
    });
  });

  it("detects Cursor from Grok Build ~/.grok directory", async () => {
    await mkdir(join(sandbox.homeDir, ".grok"));
    const engine = sandbox.launchEngine();

    expect(findTarget(await engine.listTargets(), "cursor")).toMatchObject({
      detected: true,
      enabled: false,
    });
  });

  it("does not falsely detect Gemini CLI when only Google Antigravity namespaces or shared ~/.gemini files exist", async () => {
    await mkdir(join(sandbox.homeDir, ".gemini", "config", "skills"), {
      recursive: true,
    });
    await mkdir(join(sandbox.homeDir, ".gemini", "antigravity"), {
      recursive: true,
    });
    await mkdir(join(sandbox.homeDir, ".gemini", "skills"), {
      recursive: true,
    });
    await writeFile(
      join(sandbox.homeDir, ".gemini", "GEMINI.md"),
      "# shared rules",
      "utf8"
    );
    const engine = sandbox.launchEngine();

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
      await mkdir(join(sandbox.homeDir, ".gemini"), { recursive: true });
      const markerPath = join(sandbox.homeDir, ".gemini", marker);
      if (marker.includes(".")) {
        await writeFile(markerPath, "{}", "utf8");
      } else {
        await mkdir(markerPath);
      }
      const engine = sandbox.launchEngine();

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
      await mkdir(join(sandbox.homeDir, ".gemini", namespace), {
        recursive: true,
      });
      const engine = sandbox.launchEngine();

      expect(
        findTarget(await engine.listTargets(), "antigravity")
      ).toMatchObject({
        detected: true,
        enabled: false,
      });
    }
  );

  it("updates detected Targets when an AI tool is installed later without auto-enabling it", async () => {
    const engine = sandbox.launchEngine();
    await engine.listTargets();
    await mkdir(join(sandbox.homeDir, ".cursor"));

    const relaunched = sandbox.launchEngine();

    expect(findTarget(await relaunched.listTargets(), "cursor")).toMatchObject({
      detected: true,
      enabled: false,
    });
  });
});

describe("enabling and disabling Targets", () => {
  it("remembers a detected Target the user enabled and later disabled across restarts", async () => {
    await mkdir(join(sandbox.homeDir, ".claude"));
    const engine = sandbox.launchEngine();

    const enabled = await engine.setTargetEnabled("claude-code", true);
    expect(enabled).toMatchObject({
      id: "claude-code",
      detected: true,
      enabled: true,
    });

    const afterEnableRestart = sandbox.launchEngine();
    expect(
      findTarget(await afterEnableRestart.listTargets(), "claude-code")
    ).toMatchObject({
      detected: true,
      enabled: true,
    });

    await afterEnableRestart.setTargetEnabled("claude-code", false);
    const afterDisableRestart = sandbox.launchEngine();
    expect(
      findTarget(await afterDisableRestart.listTargets(), "claude-code")
    ).toMatchObject({
      detected: true,
      enabled: false,
    });
  });

  it("treats a previously enabled built-in Target as disabled when its AI tool directory disappears", async () => {
    await mkdir(join(sandbox.homeDir, ".claude"));
    await sandbox.launchEngine().setTargetEnabled("claude-code", true);
    await rm(join(sandbox.homeDir, ".claude"), { recursive: true });

    const relaunched = sandbox.launchEngine();

    expect(
      findTarget(await relaunched.listTargets(), "claude-code")
    ).toMatchObject({
      detected: false,
      enabled: false,
    });
  });

  it("rejects enabling an undetected built-in Target", async () => {
    const engine = sandbox.launchEngine();

    await expect(engine.setTargetEnabled("opencode", true)).rejects.toThrow(
      "Cannot enable undetected Target: OpenCode"
    );
  });

  it("keeps every choice when the user enables several detected Targets at once", async () => {
    await mkdir(join(sandbox.homeDir, ".cursor"));
    await mkdir(join(sandbox.homeDir, ".codex"));
    await mkdir(join(sandbox.homeDir, ".copilot"));
    const engine = sandbox.launchEngine();

    await Promise.all([
      engine.setTargetEnabled("cursor", true),
      engine.setTargetEnabled("codex", true),
      engine.setTargetEnabled("github-copilot", true),
    ]);
    const restarted = await sandbox.launchEngine().listTargets();

    expect(
      restarted.filter((target) => target.enabled).map((target) => target.id)
    ).toEqual(["codex", "cursor", "github-copilot"]);
  });

  it("rejects enabling a Target loadout does not know about", async () => {
    const engine = sandbox.launchEngine();

    await expect(engine.setTargetEnabled("not-a-tool", true)).rejects.toThrow(
      "Unknown Target: not-a-tool"
    );
  });
});

describe("custom Targets", () => {
  it("adds a named local folder as an enabled custom Target that is still listed after loadout restarts", async () => {
    const folder = await sandbox.createFolder("my-tool", "skills");

    const result = await sandbox
      .launchEngine()
      .addCustomTarget({ name: "My Tool", skillsDir: folder });

    const expectedTarget = {
      kind: "custom",
      id: expect.any(String),
      name: "My Tool",
      skillsDir: folder,
      enabled: true,
    };
    expect(result).toEqual({ status: "added", target: expectedTarget });
    const restarted = await sandbox.launchEngine().listTargets();
    expect(customTargets(restarted)).toEqual([expectedTarget]);
  });

  it("rejects a custom Target with a blank name without saving it", async () => {
    const folder = await sandbox.createFolder("my-tool", "skills");
    const engine = sandbox.launchEngine();

    const result = await engine.addCustomTarget({
      name: "   ",
      skillsDir: folder,
    });

    expect(result).toEqual({
      status: "invalid",
      problems: [{ field: "name", message: "Give this Target a name." }],
    });
    expect(customTargets(await engine.listTargets())).toEqual([]);
  });

  it.each([
    {
      folder: "no folder",
      skillsDir: async () => "",
      message: "Choose a folder for this Target.",
    },
    {
      folder: "a relative path",
      skillsDir: async () => join("my-tool", "skills"),
      message: "Choose a folder using its full path.",
    },
    {
      folder: "a folder that does not exist",
      skillsDir: async () => join(sandbox.rootDir, "missing"),
      message: "This folder doesn't exist.",
    },
    {
      folder: "a file",
      skillsDir: async () => {
        const file = join(sandbox.rootDir, "notes.txt");
        await writeFile(file, "not a folder", "utf8");
        return file;
      },
      message: "This is a file, not a folder.",
    },
  ])(
    "rejects a custom Target for $folder without saving it",
    async ({ skillsDir, message }) => {
      const engine = sandbox.launchEngine();

      const result = await engine.addCustomTarget({
        name: "My Tool",
        skillsDir: await skillsDir(),
      });

      expect(result).toEqual({
        status: "invalid",
        problems: [{ field: "skillsDir", message }],
      });
      expect(customTargets(await engine.listTargets())).toEqual([]);
    }
  );

  it("rejects a folder that a built-in Target already uses, even when that AI tool is not detected, naming the Target that owns it", async () => {
    const codexSkillsDir = await sandbox.createFolder(
      "home",
      ".agents",
      "skills"
    );
    const engine = sandbox.launchEngine();

    const result = await engine.addCustomTarget({
      name: "Shared skills",
      skillsDir: `${codexSkillsDir}${sep}`,
    });

    expect(result).toEqual({
      status: "invalid",
      problems: [
        {
          field: "skillsDir",
          message: "OpenAI Codex already uses this folder.",
        },
      ],
    });
    expect(customTargets(await engine.listTargets())).toEqual([]);
  });

  it.runIf(["win32", "darwin"].includes(process.platform))(
    "treats differently capitalised spellings of a folder as the same folder on case-insensitive Windows and macOS file systems",
    async () => {
      await sandbox.createFolder("home", ".agents", "skills");
      const engine = sandbox.launchEngine();

      const result = await engine.addCustomTarget({
        name: "Shared skills",
        skillsDir: join(sandbox.homeDir, ".AGENTS", "Skills"),
      });

      expect(result).toEqual({
        status: "invalid",
        problems: [
          {
            field: "skillsDir",
            message: "OpenAI Codex already uses this folder.",
          },
        ],
      });
    }
  );

  it("rejects the real folder behind a link that a built-in Target uses as its skills folder", async () => {
    const dotfilesSkillsDir = await sandbox.createFolder(
      "dotfiles",
      "agent-skills"
    );
    await sandbox.createFolder("home", ".agents");
    await symlink(
      dotfilesSkillsDir,
      join(sandbox.homeDir, ".agents", "skills"),
      "junction"
    );
    const engine = sandbox.launchEngine();

    const result = await engine.addCustomTarget({
      name: "Dotfile skills",
      skillsDir: dotfilesSkillsDir,
    });

    expect(result).toEqual({
      status: "invalid",
      problems: [
        {
          field: "skillsDir",
          message: "OpenAI Codex already uses this folder.",
        },
      ],
    });
  });

  it("rejects a folder that another custom Target already uses, naming the Target that owns it", async () => {
    const folder = await sandbox.createFolder("my-tool", "skills");
    const engine = sandbox.launchEngine();
    await engine.addCustomTarget({ name: "My Tool", skillsDir: folder });

    const result = await engine.addCustomTarget({
      name: "My Other Tool",
      skillsDir: folder,
    });

    expect(result).toEqual({
      status: "invalid",
      problems: [
        { field: "skillsDir", message: "My Tool already uses this folder." },
      ],
    });
    expect(
      customTargets(await engine.listTargets()).map((target) => target.name)
    ).toEqual(["My Tool"]);
  });

  it("adds only one custom Target when the same folder is submitted twice at once", async () => {
    const folder = await sandbox.createFolder("my-tool", "skills");
    const engine = sandbox.launchEngine();

    const results = await Promise.all([
      engine.addCustomTarget({ name: "My Tool", skillsDir: folder }),
      engine.addCustomTarget({ name: "My Tool", skillsDir: folder }),
    ]);

    expect(results.map((result) => result.status)).toEqual([
      "added",
      "invalid",
    ]);
    expect(customTargets(await engine.listTargets())).toHaveLength(1);
  });

  it("disables a custom Target and enables it again, remembering each choice across restarts without touching its folder", async () => {
    const folder = await createFolderWithSkill("my-tool", "skills");
    const filesBefore = await readFilesIn(folder);
    const target = await addCustomTargetOrFail({
      name: "My Tool",
      skillsDir: folder,
    });

    const disabled = await sandbox
      .launchEngine()
      .setTargetEnabled(target.id, false);
    const afterDisableRestart = await sandbox.launchEngine().listTargets();
    await sandbox.launchEngine().setTargetEnabled(target.id, true);
    const afterEnableRestart = await sandbox.launchEngine().listTargets();

    expect(disabled).toEqual({ ...target, enabled: false });
    expect(customTargets(afterDisableRestart)).toEqual([
      { ...target, enabled: false },
    ]);
    expect(customTargets(afterEnableRestart)).toEqual([target]);
    expect(await readFilesIn(folder)).toEqual(filesBefore);
  });

  it("removes a custom Target for good while leaving every file in its folder untouched", async () => {
    const folder = await createFolderWithSkill("my-tool", "skills");
    const filesBefore = await readFilesIn(folder);
    const target = await addCustomTargetOrFail({
      name: "My Tool",
      skillsDir: folder,
    });

    await sandbox.launchEngine().removeCustomTarget(target.id);

    expect(customTargets(await sandbox.launchEngine().listTargets())).toEqual(
      []
    );
    expect(await readFilesIn(folder)).toEqual(filesBefore);
  });
});
