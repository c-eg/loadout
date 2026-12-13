import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renameWithTransientLockRetry } from "./atomic-rename";
import { readJsonFile, writeJsonFileAtomically } from "./json-file";
import { removeWithTransientLockRetry } from "./remove-with-retry";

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

  afterEach(async () => {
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
    expect(await readJsonFile(filePath, { version: 0 })).toEqual({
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
    expect(await readJsonFile(filePath, { skills: [] })).toEqual({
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
});
