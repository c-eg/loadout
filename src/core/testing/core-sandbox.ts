import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach } from "vitest";
import type { BuiltInTargetId, CoreEngine } from "../api";
import { createCoreEngine } from "../core-engine";
import type { HostEnvironment } from "../host-environment";
import { createGitHubSourceAdapter } from "../sources/github-source-adapter";
import { startFakeGitHub, type FakeGitHub } from "./fake-github";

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
  localHost(): HostEnvironment;
  launchEngine(host?: HostEnvironment): CoreEngine;
  launchEngineWithEnv(env: HostEnvironment["env"]): CoreEngine;
  installAiTool(targetId: SandboxTargetId): Promise<void>;
  enableTargets(...targetIds: SandboxTargetId[]): Promise<void>;
  skillsFolderOf(targetId: SandboxTargetId): string;
  seedTargetFolder(
    targetId: SandboxTargetId,
    folderName: string,
    files: Record<string, string>
  ): Promise<string>;
}

export function useCoreSandbox(): CoreSandbox {
  let rootDir = "";
  let github: FakeGitHub | undefined;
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
    localHost,
    launchEngine(host = localHost()) {
      const { apiBaseUrl, rawBaseUrl } = runningGitHub();
      return createCoreEngine({
        dataDir: dataDir(),
        host,
        sourceAdapter: createGitHubSourceAdapter({ apiBaseUrl, rawBaseUrl }),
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
