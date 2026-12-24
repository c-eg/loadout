import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HostEnvironment } from "../src/core/host-environment";
import {
  filesIn,
  linkFolder,
  removePath,
} from "../src/core/testing/folder-files";
import { checkDevFixture } from "./dev-fixture";

let temp = "";
const checkout = () => join(temp, "checkout");
const fixture = () => join(checkout(), ".loadout-dev");
const profile = () => join(fixture(), "Loadout Development");
const home = () => join(temp, "home");
const claudeSkills = () => join(home(), ".claude", "skills");
const profiles = () =>
  process.platform === "darwin"
    ? join(home(), "Library", "Application Support")
    : join(home(), "profiles");
const installedApp = () => join(profiles(), "Loadout Desktop");

function host(env: HostEnvironment["env"] = {}): HostEnvironment {
  return {
    platform: process.platform,
    homeDir: home(),
    env: { APPDATA: profiles(), XDG_CONFIG_HOME: profiles(), ...env },
  };
}

async function seed(folder: string) {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "SKILL.md"), "mine");
}

// Puts a link where there was a folder, if there was one.
async function redirect(from: string, to: string) {
  await mkdir(to, { recursive: true });
  await mkdir(from, { recursive: true });
  await removePath(from);
  await linkFolder(to, from);
}

beforeEach(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "loadout-dev-fixture-")));
  for (const folder of [claudeSkills(), installedApp()]) await seed(folder);
  await seed(join(profile(), "library", "notes"));
});
afterEach(() => removePath(temp));

describe("the test data that pnpm dev opens", () => {
  it("is used while it keeps to itself, even in a linked checkout", async () => {
    const linked = join(temp, "linked-checkout");
    await linkFolder(checkout(), linked);
    for (const folder of [fixture(), join(linked, ".loadout-dev")])
      await expect(checkDevFixture(folder, host())).resolves.toBeUndefined();
  });

  it.each([
    { what: "the folder itself", from: fixture, to: claudeSkills },
    { what: "its profile", from: profile, to: installedApp },
    {
      what: "something further inside",
      from: () => join(profile(), "library", "pdf-tools"),
      to: claudeSkills,
    },
  ])("is refused if $what is a link", async ({ from, to }) => {
    await redirect(from(), to());
    const before = await filesIn(home());
    await expect(checkDevFixture(fixture(), host())).rejects.toThrow(
      `${from()} is a link.`
    );
    expect(await filesIn(home())).toEqual(before);
  });

  it.each([
    {
      what: "a real Skills Folder",
      from: claudeSkills,
      to: () => join(profile(), "library"),
    },
    {
      what: "a Skills Folder set for this terminal",
      from: () => join(temp, "elsewhere", "skills"),
      to: () => join(fixture(), "Loadout Development Targets", "codex"),
      env: () => ({ CLAUDE_CONFIG_DIR: join(temp, "elsewhere") }),
    },
    { what: "the installed app's profile", from: installedApp, to: profile },
    {
      what: "the usual development sandbox",
      from: () => join(profiles(), "Loadout Development Targets"),
      to: () => join(fixture(), "Loadout Development Targets"),
    },
    {
      what: "one Skill in a real Skills Folder",
      from: () => join(claudeSkills(), "notes"),
      to: () => join(profile(), "library", "notes"),
    },
    {
      what: "the installed app's Library",
      from: () => join(installedApp(), "library"),
      to: () => join(profile(), "library"),
    },
    {
      what: "a Skills Folder around the whole checkout",
      from: () => join(home(), ".cursor", "skills"),
      to: checkout,
    },
  ])("is refused if $what leads into it", async ({ from, to, env }) => {
    await redirect(from(), to());
    const before = await filesIn(fixture());
    await expect(checkDevFixture(fixture(), host(env?.()))).rejects.toThrow(
      `${from()} leads to the test data in ${fixture()}.`
    );
    expect(await filesIn(fixture())).toEqual(before);
  });
});
