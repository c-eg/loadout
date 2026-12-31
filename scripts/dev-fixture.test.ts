import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  filesIn,
  linkFolder,
  removePath,
} from "../src/core/testing/folder-files";
import { runHidden } from "./hidden-process";
import { devArguments } from "./dev-data/arguments";
import {
  copyDevFixture,
  openDevFixture,
  openSampleData,
  prepareDev,
} from "./dev-fixture";

let temp = "";

function checkout() {
  return join(temp, "checkout");
}

function fixture() {
  return join(checkout(), ".loadout-dev");
}

function library() {
  return join(fixture(), "Loadout Development", "library");
}

function realSkills() {
  return join(temp, "home", ".claude", "skills");
}

function copies() {
  return join(temp, "copies");
}

async function seed(folder: string) {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "SKILL.md"), "mine");
}

beforeEach(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "loadout-dev-test-")));

  for (const name of ["TMPDIR", "TEMP", "TMP"]) {
    vi.stubEnv(name, copies());
  }

  await mkdir(copies());
  await seed(realSkills());
  await seed(join(library(), "notes"));
  await writeFile(join(fixture(), "repositories.json"), "[]");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await removePath(temp);
});

describe("development options", () => {
  it.each(["dev", "preview"])(
    "hands %s to Electron Vite and cleans up on exit",
    async (command) => {
      const { stdout } = await runHidden(
        process.execPath,
        ["scripts/run-electron-vite.mjs", command, "--help"],
        15000,
        { ...process.env, LOADOUT_HEADLESS: "1", LOADOUT_REAL_TARGETS: "1" }
      );
      expect(stdout.includes("Using temporary test data")).toBe(
        command === "dev"
      );
      expect(
        (await readdir(copies())).filter((name) =>
          name.startsWith("loadout-dev-")
        )
      ).toEqual([]);
    },
    20000
  );

  it.each([
    {
      input: ["--", "--watch", "offline"],
      args: ["--watch"],
      choice: "offline",
    },
    { input: [], args: [], choice: undefined },
    {
      input: ["--", "--mode=local", "offline"],
      args: ["--mode=local"],
      choice: "offline",
    },
    {
      input: ["--", "--noSandbox", "offline"],
      args: ["--noSandbox"],
      choice: "offline",
    },
    {
      input: ["--", "--rendererOnly", "typo"],
      args: ["--rendererOnly"],
      choice: "typo",
    },
    {
      input: ["--", "--inspect=9230"],
      args: ["--", "--inspect=9230"],
      choice: undefined,
    },
    { input: ["--", "first-launch"], args: [], choice: "first-launch" },
    { input: ["--", "--fixture"], args: [], choice: "--fixture" },
    { input: ["-w", "--fixture"], args: ["-w"], choice: "--fixture" },
    {
      input: ["--mode", "local", "--watch", "offline"],
      args: ["--mode", "local", "--watch"],
      choice: "offline",
    },
    {
      input: ["damaged", "--", "--foo", "bar"],
      args: ["--", "--foo", "bar"],
      choice: "damaged",
    },
  ])("routes $input", ({ input, args, choice }) => {
    expect(devArguments(input)).toEqual({ args, choice });
  });
  it.each([
    ["--", "typo"],
    ["--watch", "typo"],
    ["offline", "damaged"],
  ])("rejects %s %s with the launch list", async (first, last) => {
    await expect(prepareDev([first, last])).rejects.toThrow(
      "Choose from everything"
    );
    expect(await readdir(copies())).toEqual([]);
  });
  it("ignores real tool and account settings on an ordinary launch", async () => {
    const inherited = [
      "CODEX_HOME",
      "GEMINI_CLI_HOME",
      "OPENCODE_CONFIG_DIR",
      "XDG_CONFIG_HOME",
      "LOADOUT_GITHUB_API_URL",
      "LOADOUT_GITHUB_RAW_URL",
      "GH_TOKEN",
      "GH_CONFIG_DIR",
      "CLAUDE_CONFIG_DIR",
    ];

    for (const key of [...inherited, "APPDATA", "LOCALAPPDATA"]) {
      vi.stubEnv(key, temp);
    }

    vi.stubEnv("LOADOUT_REAL_TARGETS", "1");
    const {
      fixture: { env, close },
    } = await prepareDev([]);

    try {
      const home = join(env.LOADOUT_DEV_DATA!, "home");
      expect(env.HOME).toBe(home);
      expect(env.USERPROFILE).toBe(home);
      expect(env.APPDATA).toBe(join(home, "AppData", "Roaming"));
      expect(env.LOCALAPPDATA).toBe(join(home, "AppData", "Local"));

      for (const key of [...inherited, "LOADOUT_REAL_TARGETS"]) {
        expect(env[key]).toBeUndefined();
      }

      expect(env.LOADOUT_FIXTURE_GITHUB).toMatch(/^http:\/\/127\.0\.0\.1:/);
    } finally {
      await close();
    }

    expect(await readdir(copies())).toEqual([]);
  });
});

describe("the test data that pnpm dev opens", () => {
  it("lists the launches on a typo and removes the temporary folder", async () => {
    await expect(openSampleData("typo")).rejects.toThrow(
      "Choose from everything, first-launch, no-tools, paused-tools, damaged, offline."
    );
    expect(await readdir(copies())).toEqual([]);
  });

  it("keeps conflicting AI tool settings and GitHub CLI inside the new home and profile", async () => {
    vi.stubEnv("CLAUDE_CONFIG_DIR", join(temp, "home", ".claude"));
    vi.stubEnv("GH_TOKEN", "personal");
    const before = await filesIn(realSkills());
    const { env, close } = await openSampleData("paused-tools");

    try {
      expect(env.OPENCODE_CONFIG_DIR).toBe(join(env.HOME!, ".claude"));
      expect(env.LOADOUT_FIXTURE_GH).toBe(join(env.LOADOUT_DEV_DATA!, "gh"));
      expect(env.CLAUDE_CONFIG_DIR).toBeUndefined();
      expect(env.GH_TOKEN).toBeUndefined();
    } finally {
      await close();
    }

    expect(await filesIn(realSkills())).toEqual(before);
    expect(await readdir(copies())).toEqual([]);
  });

  it("starts the same every time and is gone afterwards, even in a linked checkout", async () => {
    const linked = join(temp, "linked-checkout");
    await linkFolder(checkout(), linked);
    const before = await filesIn(fixture());

    for (const folder of [fixture(), join(linked, ".loadout-dev")]) {
      const { env, close } = await openDevFixture(folder);
      const copy = env.LOADOUT_DEV_DATA!;
      expect(env.HOME).toBe(join(copy, "home"));
      expect(await filesIn(copy)).toEqual(before);
      await seed(join(copy, "Loadout Development", "library", "later"));
      await close();
      expect(await readdir(copies())).toEqual([]);
    }

    expect(await filesIn(fixture())).toEqual(before);
  });

  it("has its own repositories, and any other public one on GitHub", async () => {
    await writeFile(
      join(fixture(), "repositories.json"),
      JSON.stringify([
        { repository: "acme/tools", files: { "SKILL.md": "test data" } },
      ])
    );
    const realFetch = fetch;
    const asked = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith("/gone")
        ? Response.json({ message: "Not Found" }, { status: 404 })
        : Response.json(
            { full_name: "real/skills" },
            { headers: { etag: "1" } }
          )
    );
    vi.stubGlobal("fetch", asked);
    const { env, close } = await openDevFixture(fixture());
    const api = env.LOADOUT_GITHUB_API_URL!;

    try {
      const own = await realFetch(`${api}/repos/Acme/tools`);
      expect(await own.json()).toMatchObject({ full_name: "acme/tools" });
      expect(asked).not.toHaveBeenCalled();

      const real = await realFetch(`${api}/repos/real/skills?page=1`, {
        headers: { "If-None-Match": "0" },
      });
      expect(await real.json()).toEqual({ full_name: "real/skills" });
      expect(real.headers.get("etag")).toBe("1");
      const [url, request] = asked.mock.calls[0]!;
      expect(url).toBe("https://api.github.com/repos/real/skills?page=1");
      expect(new Headers(request?.headers).get("if-none-match")).toBe("0");
      expect((await realFetch(`${api}/repos/real/gone`)).status).toBe(404);
      await realFetch(`${env.LOADOUT_GITHUB_RAW_URL}/real/skills/1/SKILL.md`);
      expect(asked).toHaveBeenLastCalledWith(
        "https://raw.githubusercontent.com/real/skills/1/SKILL.md",
        expect.anything()
      );
      asked.mockRejectedValue(new TypeError("fetch failed"));
      await expect(realFetch(`${api}/repos/real/skills`)).rejects.toThrow(
        "fetch failed"
      );
    } finally {
      await close();
    }
  });

  it("can't be changed through a Skills Folder that leads into the checkout", async () => {
    await linkFolder(join(library(), "notes"), join(realSkills(), "notes"));
    const before = await filesIn(join(realSkills(), "notes"));
    const copy = await copyDevFixture(fixture());
    await removePath(join(copy, "Loadout Development", "library", "notes"));
    expect(await filesIn(join(realSkills(), "notes"))).toEqual(before);
  });

  it.each([
    { what: "the folder itself", link: fixture },
    { what: "its Library", link: library },
    { what: "one Skill", link: () => join(library(), "notes") },
  ])("is refused if $what is a link", async ({ link }) => {
    await removePath(link());
    await linkFolder(realSkills(), link());
    const before = await filesIn(realSkills());
    await expect(copyDevFixture(fixture())).rejects.toThrow(
      `${link()} is a link.`
    );
    expect(await filesIn(realSkills())).toEqual(before);
    expect(await readdir(copies())).toEqual([]);
  });

  it("leaves nothing behind if its repositories make no sense", async () => {
    await writeFile(
      join(fixture(), "repositories.json"),
      JSON.stringify([{ repository: "acme/tools" }])
    );
    await expect(openDevFixture(fixture())).rejects.toThrow(TypeError);
    expect(await readdir(copies())).toEqual([]);
  });

  // Windows has no such permission.
  it.skipIf(process.platform === "win32")(
    "is refused if some of it can't be read",
    async () => {
      const locked = join(library(), "locked");
      await mkdir(locked);
      await chmod(locked, 0);
      await expect(copyDevFixture(fixture())).rejects.toThrow("EACCES");
      expect(await readdir(copies())).toEqual([]);
      await chmod(locked, 0o755);
    }
  );
});
