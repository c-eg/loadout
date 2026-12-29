import { mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import type { Target } from "./index";
import { useCoreSandbox } from "./testing/core-sandbox";
import { linkFolder } from "./testing/folder-files";

const sandbox = useCoreSandbox();

function findTarget(targets: Target[], id: string): Target | undefined {
  return targets.find((target) => target.id === id);
}

describe("detecting built-in Targets whose Skills Folders clash", () => {
  it("pauses both Built-in Targets when an environment override gives them the same Skills Folder, even if neither AI Tool is detected", async () => {
    const sharedFolder = join(sandbox.homeDir, ".claude", "skills");
    const engine = sandbox.launchEngineWithEnv({
      OPENCODE_CONFIG_DIR: join(sandbox.homeDir, ".claude"),
    });

    const targets = await engine.listTargets();

    expect(findTarget(targets, "claude-code")).toMatchObject({
      detected: false,
      enabled: false,
      skillsFolder: sharedFolder,
      pause: {
        kind: "skills-folder-clash",
        otherTargets: [{ id: "opencode", name: "OpenCode" }],
        sharedFolder,
        explanation: `Claude Code and OpenCode both use ${sharedFolder}, so Loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR, then restart Loadout. Loadout will automatically apply your saved choices for both AI tools.`,
      },
    });
    expect(findTarget(targets, "opencode")).toMatchObject({
      detected: false,
      enabled: false,
      skillsFolder: sharedFolder,
      pause: {
        kind: "skills-folder-clash",
        otherTargets: [{ id: "claude-code", name: "Claude Code" }],
        sharedFolder,
        explanation: `OpenCode and Claude Code both use ${sharedFolder}, so Loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR, then restart Loadout. Loadout will automatically apply your saved choices for both AI tools.`,
      },
    });
    expect(findTarget(targets, "cursor")?.pause).toBeUndefined();
  });

  it("pauses both Built-in Targets when one Skills Folder sits inside another", async () => {
    const outerFolder = join(sandbox.homeDir, ".claude", "skills");
    const engine = sandbox.launchEngineWithEnv({
      OPENCODE_CONFIG_DIR: outerFolder,
    });

    const targets = await engine.listTargets();

    expect(findTarget(targets, "claude-code")).toMatchObject({
      enabled: false,
      pause: {
        kind: "skills-folder-clash",
        otherTargets: [{ id: "opencode", name: "OpenCode" }],
        sharedFolder: outerFolder,
        explanation: `OpenCode's Skills Folder is inside Claude Code's (${outerFolder}), so Loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR, then restart Loadout. Loadout will automatically apply your saved choices for both AI tools.`,
      },
    });
    expect(findTarget(targets, "opencode")).toMatchObject({
      enabled: false,
      pause: {
        kind: "skills-folder-clash",
        otherTargets: [{ id: "claude-code", name: "Claude Code" }],
        sharedFolder: outerFolder,
        explanation: `OpenCode's Skills Folder is inside Claude Code's (${outerFolder}), so Loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR, then restart Loadout. Loadout will automatically apply your saved choices for both AI tools.`,
      },
    });
  });

  it("does not treat a sibling folder with a matching name prefix as nested", async () => {
    const engine = sandbox.launchEngineWithEnv({
      CLAUDE_CONFIG_DIR: join(sandbox.homeDir, "tools"),
      OPENCODE_CONFIG_DIR: join(sandbox.homeDir, "tools", "skills-extra"),
    });

    const targets = await engine.listTargets();

    expect(findTarget(targets, "claude-code")?.pause).toBeUndefined();
    expect(findTarget(targets, "opencode")?.pause).toBeUndefined();
  });

  it("follows links and junctions to detect a same-folder clash even before either Skills Folder exists", async () => {
    const claudeDir = join(sandbox.homeDir, ".claude");
    const opencodeLink = join(sandbox.rootDir, "opencode-link");
    await mkdir(claudeDir);
    await linkFolder(claudeDir, opencodeLink);
    const sharedFolder = join(claudeDir, "skills");
    const engine = sandbox.launchEngineWithEnv({
      OPENCODE_CONFIG_DIR: opencodeLink,
    });

    const targets = await engine.listTargets();

    expect(findTarget(targets, "claude-code")?.pause).toMatchObject({
      kind: "skills-folder-clash",
      otherTargets: [{ id: "opencode", name: "OpenCode" }],
      sharedFolder,
      explanation: `Claude Code and OpenCode both use ${sharedFolder}, so Loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR and restart Loadout, or remove or repoint the folder link. Loadout will automatically apply your saved choices for both AI tools.`,
    });
    expect(findTarget(targets, "opencode")?.pause).toMatchObject({
      kind: "skills-folder-clash",
      otherTargets: [{ id: "claude-code", name: "Claude Code" }],
      sharedFolder,
      explanation: `OpenCode and Claude Code both use ${sharedFolder}, so Loadout won't add Skills to either until they point at different folders. Change or unset OPENCODE_CONFIG_DIR and restart Loadout, or remove or repoint the folder link. Loadout will automatically apply your saved choices for both AI tools.`,
    });
  });

  it("follows links and junctions on a Skills Folder to detect a nested clash", async () => {
    const claudeSkills = join(sandbox.homeDir, ".claude", "skills");
    const nestedFolder = join(claudeSkills, "nested");
    const opencodeDir = join(sandbox.homeDir, ".config", "opencode");
    await mkdir(nestedFolder, { recursive: true });
    await mkdir(opencodeDir, { recursive: true });
    await linkFolder(nestedFolder, join(opencodeDir, "skills"));
    const engine = sandbox.launchEngine();

    const targets = await engine.listTargets();

    expect(findTarget(targets, "claude-code")?.pause).toMatchObject({
      kind: "skills-folder-clash",
      otherTargets: [{ id: "opencode", name: "OpenCode" }],
      sharedFolder: claudeSkills,
      explanation: `OpenCode's Skills Folder is inside Claude Code's (${claudeSkills}), so Loadout won't add Skills to either until they point at different folders. Remove or repoint the folder link. Loadout will automatically apply your saved choices for both AI tools.`,
    });
    expect(findTarget(targets, "opencode")?.pause).toMatchObject({
      kind: "skills-folder-clash",
      otherTargets: [{ id: "claude-code", name: "Claude Code" }],
      sharedFolder: claudeSkills,
      explanation: `OpenCode's Skills Folder is inside Claude Code's (${claudeSkills}), so Loadout won't add Skills to either until they point at different folders. Remove or repoint the folder link. Loadout will automatically apply your saved choices for both AI tools.`,
    });
  });

  it("follows dangling links and junctions when neither AI Tool folder exists yet", async () => {
    const claudeDir = join(sandbox.homeDir, ".claude");
    const danglingLink = join(sandbox.rootDir, "dangling-opencode");
    await linkFolder(claudeDir, danglingLink);
    const engine = sandbox.launchEngineWithEnv({
      OPENCODE_CONFIG_DIR: danglingLink,
    });

    const targets = await engine.listTargets();

    expect(findTarget(targets, "claude-code")?.pause?.otherTargets).toEqual([
      { id: "opencode", name: "OpenCode" },
    ]);
    expect(findTarget(targets, "opencode")?.pause?.otherTargets).toEqual([
      { id: "claude-code", name: "Claude Code" },
    ]);
  });

  it.skipIf(process.platform === "win32")(
    "resolves a dangling relative symlink against its real parent directory when an ancestor is also a symlink",
    async () => {
      const realOpencodeDir = join(sandbox.homeDir, "real-opencode");
      const ancestorLink = join(sandbox.rootDir, "opencode-alias");
      await mkdir(realOpencodeDir);
      await symlink(realOpencodeDir, ancestorLink, "dir");
      await symlink(
        "../.claude/skills",
        join(realOpencodeDir, "skills"),
        "dir"
      );

      const engine = sandbox.launchEngineWithEnv({
        OPENCODE_CONFIG_DIR: ancestorLink,
      });

      const targets = await engine.listTargets();

      expect(findTarget(targets, "claude-code")?.pause?.otherTargets).toEqual([
        { id: "opencode", name: "OpenCode" },
      ]);
      expect(findTarget(targets, "opencode")?.pause?.otherTargets).toEqual([
        { id: "claude-code", name: "Claude Code" },
      ]);
    }
  );

  it("ignores trailing separators and relative segments in real temp folders", async () => {
    const claudeDir = join(sandbox.homeDir, ".claude");
    await mkdir(claudeDir);
    const engine = sandbox.launchEngineWithEnv({
      OPENCODE_CONFIG_DIR: `${join(sandbox.homeDir, ".config", "..", ".claude")}${sep}${sep}`,
    });

    const targets = await engine.listTargets();

    expect(findTarget(targets, "claude-code")?.pause?.otherTargets).toEqual([
      { id: "opencode", name: "OpenCode" },
    ]);
    expect(findTarget(targets, "opencode")?.pause?.otherTargets).toEqual([
      { id: "claude-code", name: "Claude Code" },
    ]);
  });

  it.skipIf(process.platform !== "win32" && process.platform !== "darwin")(
    "ignores letter case in real temp folders on Windows and macOS",
    async () => {
      await mkdir(join(sandbox.homeDir, ".claude"));
      const engine = sandbox.launchEngineWithEnv({
        OPENCODE_CONFIG_DIR: join(sandbox.homeDir, ".CLAUDE"),
      });

      const targets = await engine.listTargets();

      expect(findTarget(targets, "claude-code")?.pause?.otherTargets).toEqual([
        { id: "opencode", name: "OpenCode" },
      ]);
      expect(findTarget(targets, "opencode")?.pause?.otherTargets).toEqual([
        { id: "claude-code", name: "Claude Code" },
      ]);
    }
  );

  it.each<{ platform: "win32" | "darwin"; homeDir: string; override: string }>([
    {
      platform: "win32",
      homeDir: "C:\\Users\\ada",
      override: "C:/Users/ada/.CLAUDE\\\\",
    },
    {
      platform: "darwin",
      homeDir: "/Users/ada",
      override: "/Users/ada/.CLAUDE///",
    },
  ])(
    "ignores letter case and trailing separators on $platform",
    async ({ platform, homeDir, override }) => {
      const engine = sandbox.launchEngine({
        platform,
        homeDir,
        env: { OPENCODE_CONFIG_DIR: override },
      });

      const targets = await engine.listTargets();

      expect(findTarget(targets, "claude-code")?.pause?.otherTargets).toEqual([
        { id: "opencode", name: "OpenCode" },
      ]);
      expect(findTarget(targets, "opencode")?.pause?.otherTargets).toEqual([
        { id: "claude-code", name: "Claude Code" },
      ]);
    }
  );

  it("respects letter case while ignoring trailing separators and relative segments on Linux", async () => {
    const differentCaseEngine = sandbox.launchEngine({
      platform: "linux",
      homeDir: "/home/ada",
      env: { OPENCODE_CONFIG_DIR: "/home/ada/.CLAUDE" },
    });
    const differentCaseTargets = await differentCaseEngine.listTargets();
    expect(
      findTarget(differentCaseTargets, "claude-code")?.pause
    ).toBeUndefined();
    expect(findTarget(differentCaseTargets, "opencode")?.pause).toBeUndefined();

    const samePathEngine = sandbox.launchEngine({
      platform: "linux",
      homeDir: "/home/ada",
      env: { OPENCODE_CONFIG_DIR: "/home/ada/.config/../.claude///" },
    });
    const samePathTargets = await samePathEngine.listTargets();
    expect(
      findTarget(samePathTargets, "claude-code")?.pause?.otherTargets
    ).toEqual([{ id: "opencode", name: "OpenCode" }]);
  });

  it("refuses to enable paused Targets, keeps their saved enabled choices, and restores them once the clash is gone", async () => {
    const claudeDir = join(sandbox.homeDir, ".claude");
    await mkdir(claudeDir);
    await sandbox.launchEngine().setTargetEnabled("claude-code", true);

    const clashingEngine = sandbox.launchEngineWithEnv({
      OPENCODE_CONFIG_DIR: claudeDir,
    });

    const clashingTargets = await clashingEngine.listTargets();
    expect(findTarget(clashingTargets, "claude-code")).toMatchObject({
      detected: true,
      enabled: false,
      pause: { kind: "skills-folder-clash" },
    });
    expect(findTarget(clashingTargets, "opencode")).toMatchObject({
      detected: true,
      enabled: false,
      pause: { kind: "skills-folder-clash" },
    });
    await expect(
      clashingEngine.setTargetEnabled("claude-code", true)
    ).rejects.toThrow("Claude Code and OpenCode both use");
    await expect(
      clashingEngine.setTargetEnabled("opencode", true)
    ).rejects.toThrow("OpenCode and Claude Code both use");
    await expect(
      clashingEngine.setTargetEnabled("claude-code", false)
    ).rejects.toThrow("Claude Code and OpenCode both use");

    const recoveredTargets = await sandbox.launchEngine().listTargets();
    expect(findTarget(recoveredTargets, "claude-code")).toMatchObject({
      detected: true,
      enabled: true,
    });
    expect(findTarget(recoveredTargets, "claude-code")?.pause).toBeUndefined();
    expect(findTarget(recoveredTargets, "opencode")).toMatchObject({
      detected: false,
      enabled: false,
    });
    expect(findTarget(recoveredTargets, "opencode")?.pause).toBeUndefined();
  });

  it("never creates, changes, or deletes anything on disk when detecting a clash", async () => {
    const claudeDir = join(sandbox.homeDir, ".claude");
    const settingsFile = join(claudeDir, "settings.json");
    await mkdir(claudeDir);
    await writeFile(settingsFile, '{"keep":true}', "utf8");

    async function snapshot() {
      return (await readdir(sandbox.rootDir, { recursive: true })).toSorted();
    }

    const before = await snapshot();

    const engine = sandbox.launchEngineWithEnv({
      OPENCODE_CONFIG_DIR: claudeDir,
    });
    await engine.listTargets();
    await expect(engine.setTargetEnabled("claude-code", true)).rejects.toThrow(
      "both use"
    );

    expect(await snapshot()).toEqual(before);
    expect(await readFile(settingsFile, "utf8")).toBe('{"keep":true}');
  });

  it("pauses all three Targets when three built-in Targets share one Skills Folder", async () => {
    const cursorDir = join(sandbox.homeDir, ".cursor");
    const sharedFolder = join(cursorDir, "skills");
    const engine = sandbox.launchEngineWithEnv({
      CLAUDE_CONFIG_DIR: cursorDir,
      OPENCODE_CONFIG_DIR: cursorDir,
    });

    const targets = await engine.listTargets();

    expect(findTarget(targets, "claude-code")?.pause).toEqual({
      kind: "skills-folder-clash",
      otherTargets: [
        { id: "cursor", name: "Cursor" },
        { id: "opencode", name: "OpenCode" },
      ],
      sharedFolder,
      explanationParts: expect.arrayContaining([{ path: sharedFolder }]),
      explanation: `Claude Code, Cursor, and OpenCode all use ${sharedFolder}, so Loadout won't add Skills to any of them until they point at different folders. Change or unset CLAUDE_CONFIG_DIR or OPENCODE_CONFIG_DIR, then restart Loadout. Loadout will automatically apply your saved choices for these AI tools.`,
    });
  });

  it("names only the overriding environment variable when another variable is already at its default location", async () => {
    const engine = sandbox.launchEngine({
      platform: "linux",
      homeDir: "/home/ada",
      env: {
        XDG_CONFIG_HOME: "/home/ada/.config",
        CLAUDE_CONFIG_DIR: "/home/ada/.config/opencode",
      },
    });

    const targets = await engine.listTargets();

    expect(findTarget(targets, "opencode")?.pause?.explanation).toContain(
      "Change or unset CLAUDE_CONFIG_DIR, then restart Loadout"
    );
    expect(findTarget(targets, "opencode")?.pause?.explanation).not.toContain(
      "XDG_CONFIG_HOME"
    );
  });

  it("never advises unsetting Windows APPDATA even when it points outside the default profile folder", async () => {
    const engine = sandbox.launchEngine({
      platform: "win32",
      homeDir: "C:\\Users\\ada",
      env: {
        APPDATA: "D:\\Redirected\\Roaming",
        OPENCODE_CONFIG_DIR: "D:\\Redirected\\Roaming\\devin",
      },
    });

    const targets = await engine.listTargets();

    expect(findTarget(targets, "devin")?.pause?.explanation).toContain(
      "Change or unset OPENCODE_CONFIG_DIR, then restart Loadout"
    );
    expect(findTarget(targets, "devin")?.pause?.explanation).not.toContain(
      "APPDATA"
    );
  });
});
