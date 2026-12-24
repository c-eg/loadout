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
import { copyDevFixture, openDevFixture } from "./dev-fixture";

let temp = "";
const checkout = () => join(temp, "checkout");
const fixture = () => join(checkout(), ".loadout-dev");
const library = () => join(fixture(), "Loadout Development", "library");
const realSkills = () => join(temp, "home", ".claude", "skills");
// Where the copies go.
const copies = () => join(temp, "copies");

async function seed(folder: string) {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "SKILL.md"), "mine");
}

beforeEach(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "loadout-dev-test-")));
  for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, copies());
  await mkdir(copies());
  await seed(realSkills());
  await seed(join(library(), "notes"));
  await writeFile(join(fixture(), "repositories.json"), "[]");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await removePath(temp);
});

describe("the test data that pnpm dev opens", () => {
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
