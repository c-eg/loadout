import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach } from "vitest";
import type {
  BuiltInTargetId,
  CoreEngine,
  LibrarySkill,
  SkillPreview,
} from "../api";
import { createCoreEngine } from "../core-engine";
import type { FileManager } from "../file-manager";
import type { HostEnvironment } from "../host-environment";
import { configureGitHub } from "../sources/github-source-adapter";
import { renameWithTransientLockRetry } from "../storage/atomic-rename";
import { removeWithTransientLockRetry } from "../storage/remove-with-retry";
import { createFakeGitHubAccount } from "./fake-github-account";
import { namedSkillFiles } from "./skill-fixtures";
import { startFakeGitHub, type FakeFile, type FakeGitHub } from "./fake-github";

const toolFolders = {
  "claude-code": { config: ".claude", skills: ".claude" },
  cursor: { config: ".cursor", skills: ".cursor" },
  codex: { config: ".codex", skills: ".agents" },
  "github-copilot": { config: ".copilot", skills: ".copilot" },
} satisfies Partial<
  Record<BuiltInTargetId, { config: string; skills: string }>
>;

export type SandboxTargetId = keyof typeof toolFolders;

export interface HiddenAiTool {
  readonly movedFolder: string;
  restore(): Promise<void>;
}

export interface CoreSandbox {
  readonly rootDir: string;
  readonly homeDir: string;
  readonly dataDir: string;
  readonly github: FakeGitHub;
  readonly account: ReturnType<typeof createFakeGitHubAccount>;
  readonly openedFolders: readonly string[];
  readonly openedUrls: readonly string[];
  localHost(): HostEnvironment;
  launchEngine(host?: HostEnvironment, now?: () => number): CoreEngine;
  launchEngineWithEnv(env: HostEnvironment["env"]): CoreEngine;
  launchEngineWithOpenCodeClash(targetId: SandboxTargetId): CoreEngine;
  installAiTool(targetId: SandboxTargetId): Promise<void>;
  hideAiTool(targetId: SandboxTargetId): Promise<HiddenAiTool>;
  /** The version of an Unmanaged Skill the user would agree to replace. */
  versionOf(targetId: SandboxTargetId, skillName: string): Promise<string>;
  /** The version of a Modified copy the user would agree to replace. */
  modifiedVersionIn(
    targetId: SandboxTargetId,
    skillName: string
  ): Promise<string>;
  enableTargets(...targetIds: SandboxTargetId[]): Promise<void>;
  modifyBothCopies(
    skillName: string
  ): Promise<{ cursor: string; claude: string }>;
  installSkill(
    repository: string,
    files: Record<string, FakeFile>,
    targetIds: SandboxTargetId[]
  ): Promise<LibrarySkill>;
  skillsFolderOf(targetId: SandboxTargetId): string;
  skillFolderIn(targetId: SandboxTargetId, skillName: string): string;
  seedTargetFolder(
    targetId: SandboxTargetId,
    folderName: string,
    files: Record<string, string>
  ): Promise<string>;
}

export async function previewOnlySkill(
  engine: CoreEngine,
  sourceInput: string
): Promise<SkillPreview> {
  const { skills } = await engine.previewSource(sourceInput);
  const [skill, ...otherSkills] = skills;

  if (!skill || otherSkills.length > 0) {
    throw new Error(
      `Expected exactly one Skill in ${sourceInput}, but found ${skills.length}.`
    );
  }

  return skill;
}

export function disconnectGitHub(sandbox: CoreSandbox) {
  const { request } = sandbox.account;
  let offline = true;
  sandbox.account.request = (url, init) =>
    offline ? Promise.reject(new Error("Offline")) : request(url, init);

  return () => {
    offline = false;
    sandbox.account.request = request;
  };
}

export async function installTwoBranches(
  sandbox: CoreSandbox,
  engine: CoreEngine,
  repository: string
) {
  for (const [defaultBranch, names] of [
    ["main", ["alpha", "beta"]],
    ["next", ["gamma"]],
  ] as const) {
    sandbox.github.publish(repository, {
      defaultBranch,
      files: Object.fromEntries(
        names.map((name) => [
          `${name}/SKILL.md`,
          namedSkillFiles(name)["SKILL.md"],
        ])
      ),
    });
    const { skills } = await engine.previewSource(repository);
    await engine.installSkills(
      skills.map(({ source }) => ({ source, targetIds: [] }))
    );
  }
}

export async function publishChangedFolder(
  sandbox: CoreSandbox,
  repository: string,
  respond: (response: Response, requestNumber: number) => Promise<Response>
) {
  const original = {
    "folder/SKILL.md": namedSkillFiles("example")["SKILL.md"],
  };
  await sandbox.installSkill(repository, original, []);
  sandbox.github.publish(repository, {
    files: { ...original, "folder/guide": "new" },
  });
  const { request } = sandbox.account;
  const paths: string[] = [];
  sandbox.account.request = async (url, init) => {
    paths.push(new URL(url).pathname);

    return respond(await request(url, init), paths.length);
  };

  return paths;
}

export function delayBranchResponse(sandbox: CoreSandbox) {
  let release!: () => void;
  let signal!: () => void;
  const started = new Promise<void>((resolve) => {
    signal = resolve;
  });
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    const response = await request(url, init);

    if (url.includes("/branches/")) {
      signal();
      await waiting;
    }

    return response;
  };

  return { started, release };
}

export function useCoreSandbox(): CoreSandbox {
  let rootDir = "";
  let github: FakeGitHub | undefined;
  let account: ReturnType<typeof createFakeGitHubAccount>;
  let openedFolders: string[] = [];
  let openedUrls: string[] = [];
  const fileManager: FileManager = {
    async openFolder(folder) {
      openedFolders.push(folder);
    },
  };

  function homeDir() {
    return join(rootDir, "home");
  }

  function dataDir() {
    return join(rootDir, "data");
  }

  function localHost(): HostEnvironment {
    return {
      platform: process.platform,
      homeDir: homeDir(),
      env: {},
    };
  }

  function aiToolConfigFolder(targetId: SandboxTargetId) {
    return join(homeDir(), toolFolders[targetId].config);
  }

  function runningGitHub(): FakeGitHub {
    if (!github) {
      throw new Error(
        "The fake GitHub server is only available during a test."
      );
    }

    return github;
  }

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "loadout-test-"));
    await mkdir(homeDir());
    github = await startFakeGitHub();
    account = createFakeGitHubAccount(github);
    openedFolders = [];
    openedUrls = [];
  });

  afterEach(async () => {
    await github?.close();
    github = undefined;
    await removeWithTransientLockRetry(rootDir, {
      recursive: true,
      force: true,
    });
  });

  const sandbox: CoreSandbox = {
    get rootDir() {
      return rootDir;
    },
    get homeDir() {
      return homeDir();
    },
    get dataDir() {
      return dataDir();
    },
    get github() {
      return runningGitHub();
    },
    get account() {
      return account;
    },
    get openedFolders() {
      return openedFolders;
    },
    get openedUrls() {
      return openedUrls;
    },
    localHost,
    launchEngine(host = localHost(), now) {
      return createCoreEngine({
        now,
        dataDir: dataDir(),
        host,
        openGitHub: configureGitHub(account),
        fileManager,
        async openExternal(url) {
          openedUrls.push(url);
        },
      });
    },
    launchEngineWithEnv(env) {
      return sandbox.launchEngine({ ...localHost(), env });
    },
    launchEngineWithOpenCodeClash(targetId) {
      return sandbox.launchEngineWithEnv({
        OPENCODE_CONFIG_DIR: aiToolConfigFolder(targetId),
      });
    },
    async installAiTool(targetId) {
      await mkdir(aiToolConfigFolder(targetId), { recursive: true });
    },
    async hideAiTool(targetId) {
      const configFolder = aiToolConfigFolder(targetId);
      const movedFolder = `${configFolder}-moved`;
      await renameWithTransientLockRetry(configFolder, movedFolder, {
        overwrite: "forbid",
      });

      return {
        movedFolder,
        async restore() {
          await renameWithTransientLockRetry(movedFolder, configFolder, {
            overwrite: "forbid",
          });
        },
      };
    },
    async versionOf(targetId, skillName) {
      const [conflict] = await sandbox
        .launchEngine()
        .findPlacementConflicts([skillName], [targetId]);

      if (conflict?.kind !== "unmanaged-skill") {
        throw new Error(`Nothing to replace at ${skillName}.`);
      }

      return conflict.version;
    },
    async modifiedVersionIn(targetId, skillName) {
      const skills = await sandbox.launchEngine().listLibrarySkills();
      const copy = skills
        .find(({ name }) => name === skillName)
        ?.activeTargets.find(({ id }) => id === targetId);

      if (!copy?.version) {
        throw new Error(
          `No Modified copy version available for ${skillName} in ${targetId}.`
        );
      }

      return copy.version;
    },
    async enableTargets(...targetIds) {
      const engine = sandbox.launchEngine();

      for (const targetId of targetIds) {
        await sandbox.installAiTool(targetId);
        await engine.setTargetEnabled(targetId, true);
      }
    },
    async installSkill(repository, files, targetIds) {
      sandbox.github.publish(repository, { files });
      const engine = sandbox.launchEngine();
      const { source } = await previewOnlySkill(engine, repository);
      const [installed] = await engine.installSkills([{ source, targetIds }]);

      if (!installed) {
        throw new Error(`Installing ${repository} returned no Skill.`);
      }

      return installed;
    },
    async modifyBothCopies(skillName) {
      const cursor = await sandbox.seedTargetFolder("cursor", skillName, {
        local: "mine",
      });
      const claude = await sandbox.seedTargetFolder("claude-code", skillName, {
        local: "also mine",
      });

      return { cursor, claude };
    },
    skillsFolderOf(targetId) {
      return join(homeDir(), toolFolders[targetId].skills, "skills");
    },
    skillFolderIn(targetId, skillName) {
      return join(sandbox.skillsFolderOf(targetId), skillName);
    },
    async seedTargetFolder(targetId, folderName, files) {
      const folder = join(sandbox.skillsFolderOf(targetId), folderName);

      for (const [relativePath, content] of Object.entries(files)) {
        const filePath = join(folder, ...relativePath.split("/"));
        await mkdir(dirname(filePath), { recursive: true });
        await writeFile(filePath, content, "utf8");
      }

      return folder;
    },
  };

  return sandbox;
}
