import { cp, lstat, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isolatedElectronEnvironment,
  withFakeGhIn,
} from "../e2e/isolated-environment";
import { installFakeGh } from "../src/core/testing/fake-gh-executable";
import {
  startFakeGitHub,
  type FakeFile,
} from "../src/core/testing/fake-github";
import { seedState } from "./dev-data/seed";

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

function devEnvironment(folder: string) {
  const env = isolatedElectronEnvironment(join(folder, "home"));
  delete env.LOADOUT_REAL_TARGETS;

  if (process.env.LOADOUT_HEADLESS === undefined) {
    delete env.LOADOUT_HEADLESS;
  }

  return {
    ...env,
    LOADOUT_DEV_DATA: folder,
    ELECTRON_ENTRY: join(import.meta.dirname, "dev-sandbox.mjs"),
  };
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

  const env = devEnvironment(copy);

  return {
    env: {
      ...env,
      LOADOUT_GITHUB_API_URL: github.apiBaseUrl,
      LOADOUT_GITHUB_RAW_URL: github.rawBaseUrl,
    },
    close,
  };
}

/** Builds an isolated home, Library and GitHub CLI for one development launch. */
export async function openSampleData(name?: string): Promise<DevFixture> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "loadout-dev-")));
  const github = await startFakeGitHub();

  async function close() {
    await github.close();
    await removeCopy(folder);
  }

  try {
    const { troubles, paused } = await seedState({ folder, github, name });
    const gh = await installFakeGh(join(folder, "gh"));
    const env = withFakeGhIn(devEnvironment(folder), gh.folder);

    if (paused) {
      // Only the temporary home can reproduce overlapping tool settings.
      env.LOADOUT_REAL_TARGETS = "1";
      env.OPENCODE_CONFIG_DIR = join(folder, "home", ".claude");
    }

    return {
      env: {
        ...env,
        LOADOUT_FIXTURE_GITHUB: github.origin,
        LOADOUT_DEV_TROUBLES: JSON.stringify(troubles),
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
