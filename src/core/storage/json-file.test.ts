import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { linkFolder } from "../testing/folder-files";
import { moveBack, renameWithTransientLockRetry } from "./atomic-rename";
import { readJsonFile, writeJsonFileAtomically } from "./json-file";
import { removeWithTransientLockRetry } from "./remove-with-retry";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();

  return {
    ...fs,
    link: vi.fn<typeof fs.link>(fs.link),
    unlink: vi.fn<typeof fs.unlink>(fs.unlink),
  };
});

function fsError(
  code: string,
  message = `Mock ${code}`
): NodeJS.ErrnoException {
  const error = new Error(message) as NodeJS.ErrnoException;
  error.code = code;

  return error;
}

describe("atomic storage rename and JSON writes", () => {
  let tempDir = "";

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "loadout-storage-test-"));
  });

  async function describeAll() {
    return Promise.all(
      (await readdir(tempDir)).map(async (name) => {
        const { mode, ino, size } = await lstat(join(tempDir, name));

        return { name, mode, ino, size };
      })
    );
  }

  afterEach(async () => {
    vi.mocked(link).mockReset();
    vi.mocked(unlink).mockReset();
    await removeWithTransientLockRetry(tempDir, {
      recursive: true,
      force: true,
    });
  });

  it("retries transient Windows lock errors when replacing an existing JSON file", async () => {
    const filePath = join(tempDir, "settings.json");
    await writeJsonFileAtomically(filePath, { version: 1 });

    const errorCodes = ["EPERM", "EACCES", "EBUSY"];
    let attempts = 0;
    const delays: number[] = [];

    await writeJsonFileAtomically(
      filePath,
      { version: 2 },
      {
        retryDelaysMs: [10, 25, 50],
        delayFn: async (ms) => {
          delays.push(ms);
        },
        renameFn: async (from, to) => {
          const code = errorCodes[attempts];
          attempts += 1;

          if (code) {
            throw fsError(code);
          }

          await renameWithTransientLockRetry(from, to, {
            overwrite: "replace",
          });
        },
      }
    );

    expect(attempts).toBe(4);
    expect(delays).toEqual([10, 25, 50]);
    expect(await readJsonFile(filePath, z.unknown(), undefined)).toEqual({
      version: 2,
    });
    expect(await readdir(tempDir)).toEqual(["settings.json"]);
  });

  it("cleans up the staging file and preserves the previous JSON file when rename fails permanently", async () => {
    const filePath = join(tempDir, "manifest.json");
    await writeJsonFileAtomically(filePath, { skills: ["existing"] });

    let attempts = 0;

    await expect(
      writeJsonFileAtomically(
        filePath,
        { skills: ["new"] },
        {
          retryDelaysMs: [10, 25],
          delayFn: async () => {},
          renameFn: async () => {
            attempts += 1;
            throw fsError("EPERM", "still locked");
          },
        }
      )
    ).rejects.toThrow("still locked");

    expect(attempts).toBe(3);
    expect(await readJsonFile(filePath, z.unknown(), undefined)).toEqual({
      skills: ["existing"],
    });
    expect(await readdir(tempDir)).toEqual(["manifest.json"]);
  });

  it("does not retry non-transient errors and removes the staging file immediately", async () => {
    const filePath = join(tempDir, "manifest.json");
    let attempts = 0;

    await expect(
      writeJsonFileAtomically(
        filePath,
        { ok: true },
        {
          retryDelaysMs: [10, 25],
          delayFn: async () => {},
          renameFn: async () => {
            attempts += 1;
            throw fsError("EXDEV", "cross-device link not permitted");
          },
        }
      )
    ).rejects.toThrow("cross-device link not permitted");

    expect(attempts).toBe(1);
    expect(await readdir(tempDir)).toEqual([]);
  });

  it("retries transient lock errors when cleaning up the staging file after a failed rename", async () => {
    const filePath = join(tempDir, "manifest.json");
    let rmAttempts = 0;

    await expect(
      writeJsonFileAtomically(
        filePath,
        { ok: true },
        {
          retryDelaysMs: [10, 25],
          delayFn: async () => {},
          renameFn: async () => {
            throw fsError("EXDEV", "rename failed");
          },
          rmFn: async (target, options) => {
            rmAttempts += 1;

            if (rmAttempts === 1) {
              throw fsError("EBUSY", "staging file locked");
            }

            await removeWithTransientLockRetry(target, options);
          },
        }
      )
    ).rejects.toThrow("rename failed");

    expect(rmAttempts).toBe(2);
    expect(await readdir(tempDir)).toEqual([]);
  });

  it("does not retry EPERM when overwrite is forbidden and the destination already exists", async () => {
    const stagingDir = join(tempDir, ".staging");
    const destinationDir = join(tempDir, "existing-skill");
    await mkdir(stagingDir);
    await mkdir(destinationDir);
    await writeFile(join(stagingDir, "SKILL.md"), "# Skill", "utf8");

    let attempts = 0;
    const delays: number[] = [];

    await expect(
      renameWithTransientLockRetry(stagingDir, destinationDir, {
        overwrite: "forbid",
        retryDelaysMs: [10, 25, 50],
        delayFn: async (ms) => {
          delays.push(ms);
        },
        renameFn: async () => {
          attempts += 1;
          throw fsError("EPERM", "destination exists");
        },
      })
    ).rejects.toThrow("destination exists");

    expect(attempts).toBe(1);
    expect(delays).toEqual([]);
  });

  it("retries transient EPERM when overwrite is forbidden and the destination does not exist", async () => {
    const stagingDir = join(tempDir, ".staging");
    const destinationDir = join(tempDir, "new-skill");
    await mkdir(stagingDir);
    await writeFile(join(stagingDir, "SKILL.md"), "# Skill", "utf8");

    let attempts = 0;

    await renameWithTransientLockRetry(stagingDir, destinationDir, {
      overwrite: "forbid",
      retryDelaysMs: [10, 25],
      delayFn: async () => {},
      renameFn: async (from, to) => {
        attempts += 1;

        if (attempts === 1) {
          throw fsError("EPERM", "antivirus scan lock");
        }

        await renameWithTransientLockRetry(from, to, { overwrite: "forbid" });
      },
    });

    expect(attempts).toBe(2);
    expect(await readdir(destinationDir)).toEqual(["SKILL.md"]);
  });

  it.each([
    {
      what: "a file",
      create: (path: string) => writeFile(path, "kept"),
    },
    { what: "an empty folder", create: (path: string) => mkdir(path) },
    {
      what: "a folder link",
      create: (path: string) => linkFolder(tmpdir(), path),
    },
  ])(
    "puts nothing where $what has turned up, whatever it is moving",
    async ({ create }) => {
      const [taken, file, folder, shortcut] = [
        "taken",
        "file",
        "folder",
        "link",
      ].map((name) => join(tempDir, name)) as [string, string, string, string];
      await create(taken);
      await writeFile(file, "moving");
      await mkdir(folder);
      await linkFolder(folder, shortcut);
      const before = await describeAll();

      for (const from of [file, folder, shortcut]) {
        await expect(moveBack(from, taken)).rejects.toMatchObject({
          code: "EEXIST",
        });
      }

      expect(await describeAll()).toEqual(before);
    }
  );

  it("finishes moving a file that something locks for a moment", async () => {
    const from = join(tempDir, "from");
    const to = join(tempDir, "to");
    await writeFile(from, "moving");
    vi.mocked(unlink).mockRejectedValueOnce(fsError("EBUSY"));
    await moveBack(from, to);
    expect(await readdir(tempDir)).toEqual(["to"]);
    expect(await readFile(to, "utf8")).toBe("moving");
  });

  it("moves a file on a drive without hard links", async () => {
    const from = join(tempDir, "from");
    const to = join(tempDir, "to");
    await writeFile(from, "moving");
    vi.mocked(link).mockRejectedValue(fsError("ENOTSUP"));
    await moveBack(from, to);
    expect(await readdir(tempDir)).toEqual(["to"]);
    await writeFile(from, "another");
    await expect(moveBack(from, to)).rejects.toMatchObject({ code: "EEXIST" });
    expect(await readFile(to, "utf8")).toBe("moving");
  });
});
