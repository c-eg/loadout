import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach } from "vitest";
import type { CoreEngine } from "../api";
import { createCoreEngine } from "../core-engine";
import type { HostEnvironment } from "../host-environment";

export interface CoreSandbox {
  readonly rootDir: string;
  readonly homeDir: string;
  readonly dataDir: string;
  localHost(): HostEnvironment;
  launchEngine(host?: HostEnvironment): CoreEngine;
  createFolder(...segments: string[]): Promise<string>;
}

export function useCoreSandbox(): CoreSandbox {
  let rootDir = "";
  const homeDir = () => join(rootDir, "home");
  const dataDir = () => join(rootDir, "data");
  const localHost = (): HostEnvironment => ({
    platform: process.platform,
    homeDir: homeDir(),
    env: {},
  });

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "loadout-test-"));
    await mkdir(homeDir());
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  return {
    get rootDir() {
      return rootDir;
    },
    get homeDir() {
      return homeDir();
    },
    get dataDir() {
      return dataDir();
    },
    localHost,
    launchEngine(host = localHost()) {
      return createCoreEngine({ dataDir: dataDir(), host });
    },
    async createFolder(...segments) {
      const folder = join(rootDir, ...segments);
      await mkdir(folder, { recursive: true });
      return folder;
    },
  };
}
