import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { HostEnvironment } from "./host-environment";
import { createGitHubCli } from "./sources/github-cli";
import {
  buildFakeGhShim,
  installFakeGh,
  type FakeGhState,
} from "./testing/fake-gh-executable";
import { removePath } from "./testing/folder-files";

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();

  return { ...actual, spawn: vi.fn<typeof actual.spawn>(actual.spawn) };
});
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();

  return { ...actual, access: vi.fn<typeof actual.access>(actual.access) };
});
const { access: reallyAccess } =
  await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");

let temp = "";

function onPath() {
  return join(temp, "path");
}

function hostWith(env: HostEnvironment["env"]): HostEnvironment {
  const inherited = Object.entries(process.env).filter(
    ([name]) =>
      !/^(path|gh_.*|github_.*|programfiles.*|programw6432|localappdata|programdata)$/i.test(
        name
      )
  );

  return {
    platform: process.platform,
    homeDir: join(temp, "home"),
    env: { ...Object.fromEntries(inherited), ...env },
  };
}

function cliOnPath(env: HostEnvironment["env"] = {}) {
  return createGitHubCli(hostWith({ PATH: onPath(), ...env }));
}

function installed() {
  return process.platform === "win32"
    ? join(temp, "Program Files", "GitHub CLI")
    : join(temp, "home", ".local", "bin");
}

function programFiles() {
  return { ProgramFiles: join(temp, "Program Files") };
}

// Compiling can use up the time limit of whichever test happens to run first.
beforeAll(async () => {
  if (process.platform === "win32") {
    await buildFakeGhShim();
  }
}, 15_000);
beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), "loadout-gh-"));
  vi.mocked(spawn).mockClear();
  // Loadout goes on looking after a GitHub CLI it can't use. It must never find
  // one that is really on this computer, which would hand over a real token.
  vi.mocked(access).mockImplementation(async (path, mode) => {
    const file = String(path);

    if (/^gh(\.exe)?$/.test(basename(file)) && !file.startsWith(temp)) {
      throw new Error("Not one of the test's own.");
    }

    return reallyAccess(path, mode);
  });
});
afterEach(() => removePath(temp));

describe("reading a token from GitHub CLI", () => {
  it("asks for the active github.com account, whatever the terminal exported", async () => {
    const gh = await installFakeGh(onPath(), {
      warning: "! This token will expire on 2026-12-28T00:00:00Z",
    });
    const cli = cliOnPath({
      GH_TOKEN: "ghp_temporary",
      GITHUB_TOKEN: "ghp_other",
      GH_HOST: "github.example.com",
      GH_PAGER: "less",
      GH_CONFIG_DIR: temp,
    });
    expect(await cli.readToken()).toEqual({
      kind: "token",
      token: "gho_fixture",
    });
    const env = {
      GH_CONFIG_DIR: temp,
      GH_PROMPT_DISABLED: "1",
      GH_NO_UPDATE_NOTIFIER: "1",
      GH_PAGER: "",
      NO_COLOR: "1",
    };
    expect(await gh.calls()).toEqual([
      { args: ["--version"], env, overrides: [], stdin: "" },
      {
        args: ["auth", "token", "--hostname", "github.com"],
        env,
        overrides: [],
        stdin: "",
      },
    ]);
  });

  it("asks for one account by name, whichever is active", async () => {
    const gh = await installFakeGh(onPath(), {
      tokens: { octocat: "gho_personal", work: "github_pat_work" },
      active: "octocat",
    });
    expect(await cliOnPath().readToken("work")).toEqual({
      kind: "token",
      token: "github_pat_work",
    });
    expect((await gh.calls()).at(-1)?.args).toEqual([
      "auth",
      "token",
      "--hostname",
      "github.com",
      "--user",
      "work",
    ]);
  });

  it("starts the program itself without a window and gives a refresh time to finish", async () => {
    await installFakeGh(onPath());
    await cliOnPath().readToken();
    expect(spawn).toHaveBeenCalledTimes(2);

    for (const [file, , options] of vi.mocked(spawn).mock.calls) {
      expect(file).toBe(
        join(onPath(), process.platform === "win32" ? "gh.exe" : "gh")
      );
      expect(options).toMatchObject({
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      expect(options.shell).toBeUndefined();
      expect(options.timeout).toBeGreaterThanOrEqual(60_000);
    }
  });

  it.each<[string, string | undefined, Partial<FakeGhState>, string]>([
    ["nobody is signed in", undefined, { tokens: {} }, "signed-out"],
    ["the account signed out", "gone", {}, "account-missing"],
    [
      "GitHub ended the sign-in",
      "octocat",
      {
        failure:
          "the token for github.com has expired for account octocat; please run 'gh auth login' to re-authenticate",
      },
      "account-missing",
    ],
    [
      "something else went wrong",
      "octocat",
      { failure: "failed to read configuration: gho_fixture" },
      "failed",
    ],
    [
      "it prints something that can't be a token",
      undefined,
      { tokens: { octocat: "gho_a\ngho_b" } },
      "failed",
    ],
  ])("reports only that %s", async (_, login, state, kind) => {
    await installFakeGh(onPath(), state);
    expect(await cliOnPath().readToken(login)).toEqual({ kind });
  });
});

describe("the GitHub CLI version", () => {
  it.each(["2.39.2", "1.99.0"])(
    "refuses %s before asking for a token",
    async (version) => {
      const gh = await installFakeGh(onPath(), { version });
      expect(await cliOnPath().readToken()).toEqual({
        kind: "outdated",
        version,
      });
      expect(await gh.calls()).toHaveLength(1);
      expect(spawn).toHaveBeenCalledTimes(1);
    }
  );

  it.each(["2.40.0", "2.45.0-1ubuntu0.3", "3.0.0"])(
    "accepts %s",
    async (version) => {
      await installFakeGh(onPath(), { version });
      expect(await cliOnPath().readToken()).toMatchObject({ kind: "token" });
    }
  );
});

describe("finding GitHub CLI", () => {
  it("looks where it is usually installed if PATH doesn't lead there", async () => {
    await installFakeGh(installed());
    const cli = createGitHubCli(hostWith({ PATH: temp, ...programFiles() }));
    expect(await cli.readToken()).toMatchObject({ kind: "token" });
  });

  it("passes over an old one on PATH for a newer one", async () => {
    await installFakeGh(onPath(), { version: "2.23.0" });
    await installFakeGh(installed(), { tokens: { octocat: "gho_newer" } });
    expect(await cliOnPath(programFiles()).readToken()).toEqual({
      kind: "token",
      token: "gho_newer",
    });
  });

  it("only looks in the folders PATH names in full", async () => {
    await installFakeGh(onPath());
    // An empty entry, or a relative one, means whichever folder is current.
    vi.spyOn(process, "cwd").mockReturnValue(onPath());
    const cli = createGitHubCli({
      ...hostWith({ PATH: ["", "."].join(delimiter) }),
      platform: "win32",
    });
    expect(await cli.readToken()).toEqual({ kind: "missing" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("isn't confused by a folder called gh", async () => {
    await mkdir(join(onPath(), "gh"), { recursive: true });
    await mkdir(join(onPath(), "gh.exe"));
    const cli = createGitHubCli({
      ...hostWith({ PATH: onPath() }),
      platform: "win32",
    });
    expect(await cli.readToken()).toEqual({ kind: "missing" });
  });
});
