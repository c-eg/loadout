import assert from "node:assert/strict";
import {
  lstat,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createTempFolder } from "../../../../scripts/capture-temp-root.ts";

export const repo = await realpath(resolve(import.meta.dirname, "../../../.."));
const temp = await realpath(tmpdir());
const prefix = "loadout-sandbox-";
const ready = "loadout-sandbox.json";
const incomplete = "loadout-sandbox.incomplete.json";
const busy = "Sandbox in use. Quit Loadout first.";
const removal = { recursive: true, maxRetries: 10, retryDelay: 100 };

function running(pid) {
  try {
    process.kill(Number(pid), 0);

    return true;
  } catch (error) {
    // Access denied or an ambiguous PID must never grant permission to delete.
    if (error.code !== "ESRCH") {
      throw error;
    }

    return false;
  }
}

// Electron registers itself in guard.cjs before the app runs. Its launcher
// can die first. Use non-recursive removal so a late registration wins.
async function release(lock) {
  for (const name of await readdir(lock)) {
    const child = /^electron-(\d+)$/.exec(name);
    assert(child && !running(child[1]), busy);
    await rmdir(join(lock, name));
  }

  await rmdir(lock);
}

async function exclusive(root, use) {
  // Publish our PID atomically before looking for contenders. Two concurrent
  // callers can both back off, but cannot both miss each other's claim.
  const lock = await mkdtemp(join(root, "in-use-" + process.pid + "-"));

  try {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      const path = join(root, entry.name);

      if (path === lock || !entry.name.startsWith("in-use")) {
        continue;
      }

      const owner = /^in-use-(\d+)-[a-zA-Z0-9]{6}$/.exec(entry.name);
      assert(entry.isDirectory() && owner && !running(owner[1]), busy);
      await release(path);
    }

    await use(lock);
  } finally {
    await release(lock);
  }
}

async function ownership(root) {
  for (const name of [ready, incomplete]) {
    const file = join(root, name);
    const stat = await lstat(file).catch((error) => {
      if (error.code !== "ENOENT") {
        throw error;
      }
    });

    if (!stat) {
      continue;
    }

    assert(stat.isFile(), "Unexpected sandbox marker");
    const saved = JSON.parse(await readFile(file, "utf8"));
    assert(
      saved.root === root && (await realpath(saved.repo)) === repo,
      "Not a sandbox created by this checkout"
    );

    return { name, saved };
  }

  throw new Error("Missing sandbox ownership marker");
}

export async function createSandbox(args, seed) {
  const folder = await createTempFolder(prefix, temp);
  const root = folder.path;
  const id = root.slice(-6);

  try {
    await exclusive(root, async (lock) => {
      await writeFile(
        join(root, incomplete),
        JSON.stringify({ root, repo, args }),
        { flag: "wx" }
      );
      await seed({ root, id, lock });
      await rename(join(root, incomplete), join(root, ready));
    });
  } catch (error) {
    // Leave interrupted work recoverable, including a failed automatic cleanup.
    await cleanSandbox(id).catch((cleanup) =>
      console.error("Cleanup failed", cleanup.message)
    );
    throw error;
  }

  return id;
}

async function ownedRoot(id) {
  assert(/^[A-Za-z0-9]{6}$/.test(id), "Expected a six-character sandbox ID");
  const root = join(temp, prefix + id);
  assert(
    (await lstat(root)).isDirectory() && (await realpath(root)) === root,
    "Unexpected sandbox path"
  );
  // Check before creating any lock in this directory.
  await ownership(root);

  return root;
}

export async function useSandbox(id, launch) {
  const root = await ownedRoot(id);
  await exclusive(root, async (lock) => {
    const { name, saved } = await ownership(root);
    assert(
      name === ready,
      "Incomplete sandbox. Run clean and create a new one."
    );
    const entries = await readdir(root, {
      recursive: true,
      withFileTypes: true,
    });
    assert(
      !entries.some((e) => e.isSymbolicLink()),
      "Unexpected link inside sandbox"
    );
    await launch({ root, lock, args: saved.args });
  });
}

export async function cleanSandbox(id) {
  const root = await ownedRoot(id);
  const marker = join(root, incomplete);
  let removed;

  try {
    await exclusive(root, async () => {
      const { name, saved } = await ownership(root);

      if (name === ready) {
        await rename(join(root, ready), marker);
      }

      for (const entry of await readdir(root)) {
        if (entry === incomplete || entry.startsWith("in-use")) {
          continue;
        }

        await rm(join(root, entry), removal);
      }

      // Keep proof of ownership through every potentially locked data file.
      await unlink(marker);
      removed = saved;
    });
    await rmdir(root);
  } catch (error) {
    if (removed) {
      await writeFile(marker, JSON.stringify(removed), { flag: "wx" });
    }

    throw error;
  }

  console.log("Removed", root);
}
