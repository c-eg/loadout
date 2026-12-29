import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, parse } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempFolder } from "./capture-temp-root";

let outer: string;

beforeEach(async () => {
  outer = await mkdtemp(join(tmpdir(), "loadout-temp-root-"));
});

afterEach(async () => {
  await rm(outer, { recursive: true, force: true });
});

describe("capture temp folders", () => {
  it("uses the OS temp folder by default and removes only its own folder", async () => {
    const folder = await createTempFolder("loadout-capture-");
    await writeFile(join(folder.path, "sample.txt"), "sample");

    expect(dirname(folder.path)).toBe(tmpdir());
    await folder.remove();
    await expect(readdir(folder.path)).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("keeps an existing root and everything else in it", async () => {
    const root = join(outer, "lt");
    await mkdir(join(root, "earlier"), { recursive: true });
    await writeFile(join(root, "notes.txt"), "keep");

    const folder = await createTempFolder("capture-", root);
    expect(dirname(folder.path)).toBe(root);
    await mkdir(join(folder.path, "home", ".claude"), { recursive: true });
    await folder.remove();

    expect((await readdir(root)).toSorted()).toEqual(["earlier", "notes.txt"]);
  });

  it("removes the root folders it created once the session is gone", async () => {
    const root = join(outer, "a", "b");

    const folder = await createTempFolder("capture-", root);
    await writeFile(join(folder.path, "sample.txt"), "sample");
    await folder.remove();

    expect(await readdir(outer)).toEqual([]);
  });

  it("keeps a folder on the way to the root that another process made", async () => {
    await mkdir(join(outer, "a"));

    const folder = await createTempFolder("capture-", join(outer, "a", "b"));
    await folder.remove();

    expect(await readdir(outer)).toEqual(["a"]);
    expect(await readdir(join(outer, "a"))).toEqual([]);
  });

  it("removes created folders whose names start with two dots", async () => {
    const folder = await createTempFolder(
      "capture-",
      join(outer, "a", "..cache")
    );
    await folder.remove();

    expect(await readdir(outer)).toEqual([]);
  });

  it("fails on a root that is a file", async () => {
    const root = join(outer, "lt");
    await writeFile(root, "not a folder");

    await expect(createTempFolder("capture-", root)).rejects.toMatchObject({
      code: "EEXIST",
    });
    expect(await readdir(outer)).toEqual(["lt"]);
  });

  // Share roots refuse mkdir with EPERM. Needs the local administrative share.
  const shareRoot = `\\\\?\\UNC\\localhost\\${parse(tmpdir()).root[0]}$\\`;
  it.runIf(process.platform === "win32" && existsSync(shareRoot))(
    "uses a namespaced share root without claiming it",
    async () => {
      const folder = await createTempFolder("loadout-capture-test-", shareRoot);
      expect(existsSync(folder.path)).toBe(true);
      await folder.remove();

      expect(existsSync(folder.path)).toBe(false);
      expect(existsSync(shareRoot)).toBe(true);
    }
  );

  it.runIf(process.platform === "win32")(
    "fails on a root whose drive is missing",
    async () => {
      const drive = [..."ZYXWVUTSRQPONMLKJIHGFED"].find(
        (letter) => !existsSync(`${letter}:\\`)
      );

      if (drive === undefined) {
        return;
      }

      for (const root of [`${drive}:\\lt`, `${drive}:\\`]) {
        await expect(createTempFolder("capture-", root)).rejects.toMatchObject({
          code: "ENOENT",
        });
      }
    }
  );

  it("keeps a created root once something else is added to it", async () => {
    const root = join(outer, "a", "b");

    const folder = await createTempFolder("capture-", root);
    await writeFile(join(outer, "a", "other.txt"), "keep");
    await folder.remove();

    expect(await readdir(join(outer, "a"))).toEqual(["other.txt"]);
  });
});
