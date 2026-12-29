import { cp, lstat, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolatedElectronEnvironment } from "../e2e/isolated-environment";
import {
  startFakeGitHub,
  type FakeFile,
} from "../src/core/testing/fake-github";

// Loadout still holds some of its files for a moment after it closes.
function removeCopy(folder: string): Promise<void> {
  return rm(folder, { recursive: true, force: true, maxRetries: 10 });
}

// A launch with test data gets a copy of its own. It can't lead out, because
// links are refused, and nobody's Skills Folder or profile can lead into a
// folder that is new.
export async function copyDevFixture(folder: string): Promise<string> {
  const copy = await realpath(await mkdtemp(join(tmpdir(), "loadout-dev-")));

  try {
    await cp(folder, copy, {
      recursive: true,
      async filter(source) {
        if ((await lstat(source)).isSymbolicLink()) {
          throw new Error(
            `${source} is a link. Remove it, because test data can't lead to other folders.`
          );
        }

        return true;
      },
    });

    return copy;
  } catch (error) {
    // Why it can't be used matters more than a copy left behind.
    await removeCopy(copy).catch(() => {});
    throw error;
  }
}

export interface DevFixture {
  env: Record<string, string>;
  close(): Promise<void>;
}

const realGitHub = {
  api: "https://api.github.com",
  raw: "https://raw.githubusercontent.com",
};

// Starts a stand-in for GitHub in this process, and returns the environment to
// launch Loadout in. Whatever it doesn't have comes from the real one, so any
// public repository can be added.
export async function openDevFixture(folder: string): Promise<DevFixture> {
  // Replay commits in order, so installed revisions still resolve.
  const repositories = JSON.parse(
    await readFile(join(folder, "repositories.json"), "utf8")
  ) as Array<{ repository: string; files: Record<string, FakeFile> }>;
  const copy = await copyDevFixture(folder);
  const github = await startFakeGitHub((area, path, request) =>
    fetch(realGitHub[area] + path, request)
  );

  async function close() {
    await github.close();
    await removeCopy(copy);
  }

  try {
    for (const { repository, files } of repositories) {
      github.publish(repository, { files });
    }
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }

  const env = isolatedElectronEnvironment(join(copy, "home"));
  // Targets are sandboxed like in any other development launch, and a window
  // opens unless this one was asked not to.
  delete env.LOADOUT_REAL_TARGETS;

  if (process.env.LOADOUT_HEADLESS === undefined) {
    delete env.LOADOUT_HEADLESS;
  }

  return {
    env: {
      ...env,
      LOADOUT_GITHUB_API_URL: github.apiBaseUrl,
      LOADOUT_GITHUB_RAW_URL: github.rawBaseUrl,
      LOADOUT_DEV_DATA: copy,
      ELECTRON_ENTRY: join(import.meta.dirname, "dev-sandbox.mjs"),
    },
    close,
  };
}
