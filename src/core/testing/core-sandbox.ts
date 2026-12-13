import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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
import { createGitHubConnection } from "../sources/github-source-adapter";
import { createFakeGitHubAccount } from "./fake-github-account";
import { startFakeGitHub, type FakeFile, type FakeGitHub } from "./fake-github";

const aiToolConfigFolders = {
  "claude-code": ".claude",
  cursor: ".cursor",
} as const satisfies Partial<Record<BuiltInTargetId, string>>;

export type SandboxTargetId = keyof typeof aiToolConfigFolders;

export interface CoreSandbox {
  readonly rootDir: string;
  readonly homeDir: string;
  readonly dataDir: string;
  readonly github: FakeGitHub;
  readonly account: ReturnType<typeof createFakeGitHubAccount>;
  readonly openedFolders: readonly string[];
  localHost(): HostEnvironment;
  launchEngine(host?: HostEnvironment): CoreEngine;
  launchEngineWithEnv(env: HostEnvironment["env"]): CoreEngine;
  installAiTool(targetId: SandboxTargetId): Promise<void>;
  enableTargets(...targetIds: SandboxTargetId[]): Promise<void>;
  installSkill(
    repository: string,
    files: Record<string, FakeFile>,
    targetIds: SandboxTargetId[]
  ): Promise<LibrarySkill>;
  skillsFolderOf(targetId: SandboxTargetId): string;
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

export function useCoreSandbox(): CoreSandbox {
  let rootDir = "";
  let github: FakeGitHub | undefined;
  let account: ReturnType<typeof createFakeGitHubAccount>;
  let openedFolders: string[] = [];
  const fileManager: FileManager = {
    async openFolder(folder) {
      openedFolders.push(folder);
    },
  };
  const homeDir = () => join(rootDir, "home");
  const dataDir = () => join(rootDir, "data");
  const localHost = (): HostEnvironment => ({
    platform: process.platform,
    homeDir: homeDir(),
    env: {},
  });
  const aiToolConfigFolder = (targetId: SandboxTargetId) =>
    join(homeDir(), aiToolConfigFolders[targetId]);
  const runningGitHub = (): FakeGitHub => {
    if (!github) {
      throw new Error(
        "The fake GitHub server is only available during a test."
      );
    }
    return github;
  };

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "loadout-test-"));
    await mkdir(homeDir());
    github = await startFakeGitHub();
    account = createFakeGitHubAccount();
    openedFolders = [];
  });

  afterEach(async () => {
    await github?.close();
    github = undefined;
    await rm(rootDir, { recursive: true, force: true });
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
    localHost,
    launchEngine(host = localHost()) {
      const { apiBaseUrl, rawBaseUrl } = runningGitHub();
      return createCoreEngine({
        dataDir: dataDir(),
        host,
        ...createGitHubConnection({
          signIn: account,
          request(url, init) {
            const endpoint = new URL(url);
            if (
              endpoint.origin === "https://api.github.com" &&
              endpoint.pathname.startsWith("/repos/")
            ) {
              return fetch(
                apiBaseUrl + endpoint.pathname + endpoint.search,
                init
              );
            }
            if (
              endpoint.origin === "https://raw.githubusercontent.com" &&
              !new Headers(init.headers).has("authorization")
            ) {
              return fetch(rawBaseUrl + endpoint.pathname, init);
            }
            return account.request(url, init);
          },
        }),
        fileManager,
      });
    },
    launchEngineWithEnv(env) {
      return sandbox.launchEngine({ ...localHost(), env });
    },
    async installAiTool(targetId) {
      await mkdir(aiToolConfigFolder(targetId), { recursive: true });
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
    skillsFolderOf(targetId) {
      return join(aiToolConfigFolder(targetId), "skills");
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
