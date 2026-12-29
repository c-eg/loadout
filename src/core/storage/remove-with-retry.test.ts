import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeWithTransientLockRetry } from "./remove-with-retry";

function fsError(
  code: string,
  message = `Mock ${code}`
): NodeJS.ErrnoException {
  const error = new Error(message) as NodeJS.ErrnoException;
  error.code = code;

  return error;
}

describe("removeWithTransientLockRetry", () => {
  let tempDir = "";

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "loadout-remove-test-"));
  });

  afterEach(async () => {
    await removeWithTransientLockRetry(tempDir, {
      recursive: true,
      force: true,
    });
  });

  it("retries transient Windows lock errors and removes the folder", async () => {
    const folder = join(tempDir, "pdf-tools");
    await mkdir(folder);
    await writeFile(join(folder, "SKILL.md"), "# Skill", "utf8");

    const errorCodes = ["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"];
    let attempts = 0;
    const delays: number[] = [];

    await removeWithTransientLockRetry(folder, {
      recursive: true,
      force: true,
      retryDelaysMs: [10, 25, 50, 100],
      delayFn: async (ms) => {
        delays.push(ms);
      },
      rmFn: async (target, options) => {
        const code = errorCodes[attempts];
        attempts += 1;

        if (code) {
          throw fsError(code);
        }

        await removeWithTransientLockRetry(target, options);
      },
    });

    expect(attempts).toBe(5);
    expect(delays).toEqual([10, 25, 50, 100]);
    expect(await readdir(tempDir)).toEqual([]);
  });

  it("does not retry ENOTEMPTY when recursive is false", async () => {
    let attempts = 0;
    const delays: number[] = [];

    await expect(
      removeWithTransientLockRetry(join(tempDir, "dir"), {
        force: true,
        retryDelaysMs: [10, 25],
        delayFn: async (ms) => {
          delays.push(ms);
        },
        rmFn: async () => {
          attempts += 1;
          throw fsError("ENOTEMPTY", "directory not empty");
        },
      })
    ).rejects.toThrow("directory not empty");

    expect(attempts).toBe(1);
    expect(delays).toEqual([]);
  });

  it("does not retry non-transient errors", async () => {
    let attempts = 0;

    await expect(
      removeWithTransientLockRetry(join(tempDir, "missing"), {
        retryDelaysMs: [10, 25],
        delayFn: async () => {},
        rmFn: async () => {
          attempts += 1;
          throw fsError("ENOENT", "no such file");
        },
      })
    ).rejects.toThrow("no such file");

    expect(attempts).toBe(1);
  });

  it("throws the final error once retries are exhausted", async () => {
    let attempts = 0;

    await expect(
      removeWithTransientLockRetry(join(tempDir, "locked"), {
        recursive: true,
        force: true,
        retryDelaysMs: [10, 25],
        delayFn: async () => {},
        rmFn: async () => {
          attempts += 1;
          throw fsError("EBUSY", "resource busy");
        },
      })
    ).rejects.toThrow("resource busy");

    expect(attempts).toBe(3);
  });
});
