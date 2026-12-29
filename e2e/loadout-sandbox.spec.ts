import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { runHidden } from "../scripts/hidden-process";
import { openAppearanceFile } from "../src/core/library/appearance-file";
import {
  filesIn,
  linkFolder,
  removePath,
} from "../src/core/testing/folder-files";

const scripts = join(
  import.meta.dirname,
  "../.agents/skills/loadout-sandbox/scripts"
);
const cli = join(scripts, "sandbox.mjs");
const folders = pathToFileURL(join(scripts, "folders.mjs")).href;
let temp: string;

test.beforeEach(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "sandbox test ")));
});
test.afterEach(async () => {
  await removePath(temp);
});

function node(...args: string[]) {
  return runHidden(process.execPath, args, 30000, {
    ...process.env,
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
  });
}

async function create(...args: string[]) {
  const { stdout } = await node(cli, "create", ...args);
  const [root = ""] = stdout.trim().split(/\r?\n/);
  expect(root.startsWith(join(temp, "loadout-sandbox-"))).toBe(true);

  return { root, id: root.slice(-6), stdout };
}

test("seeds matching names in both tools and rejects impossible counts", async () => {
  const { root, id } = await create("matching", "--count", "5");
  const names = await readdir(join(root, "home", ".claude", "skills"));
  expect(names).toHaveLength(5);
  expect(
    (await readdir(join(root, "home", ".agents", "skills"))).toSorted()
  ).toEqual(names.toSorted());
  await node(cli, "clean", id);
  await expect(
    create("updates", "--count", "2", "--pending", "3")
  ).rejects.toThrow(/--pending must/);
  await expect(create("mixed", "--count", "2")).rejects.toThrow(/--count must/);
  expect(await readdir(temp)).toEqual([]);
});

test("reopens from another directory with Electron driving the renderer theme", async () => {
  const { root, id, stdout } = await create(
    "library",
    "--count",
    "30",
    "--codex",
    "10"
  );
  const printed = stdout.match(/^node '(.+)' verify (\w+)$/m);
  expect(printed?.[2]).toBe(id);
  const script = printed![1]!.replaceAll(
    process.platform === "win32" ? "''" : "'\\''",
    "'"
  );
  expect(script).toBe(await realpath(cli));
  expect(stdout).toContain(printed![0].replace("' verify ", "' open "));
  expect(await readdir(join(root, "home", ".agents", "skills"))).toHaveLength(
    10
  );
  const appearance = openAppearanceFile(
    join(root, "Loadout Development", "appearance.json")
  );

  for (const theme of ["dark", "light"] as const) {
    await appearance.save(theme);
    await node(
      "--import=data:text/javascript,process.chdir(process.env.TMPDIR)",
      script,
      "verify",
      id
    );
    expect(await appearance.read()).toBe(theme);
  }

  await node(cli, "clean", id);
  expect(await readdir(temp)).toEqual([]);
});

test("recovers an interrupted create only when the launcher and Electron are gone", async () => {
  // Exit without running finally. Stand in for a surviving Electron process
  // using this worker's live PID, then remove its registration.
  const { stdout } = await node(
    "--input-type=module",
    "--eval",
    `
    import { mkdirSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    import { createSandbox } from ${JSON.stringify(folders)};
    await createSandbox(["fresh"], ({root, id, lock}) => {
      const child = join(lock, "electron-${process.pid}");
      mkdirSync(child);
      writeFileSync(join(root, "partial"), "keep");
      writeFileSync(1, JSON.stringify({id, child}));
      process.exit(0);
    });
  `
  );
  const { id, child } = JSON.parse(stdout);
  await expect(node(cli, "clean", id)).rejects.toThrow(/Sandbox in use/);
  await removePath(child);
  await expect(node(cli, "verify", id)).rejects.toThrow(/Incomplete sandbox/);
  await node(cli, "clean", id);
  expect(await readdir(temp)).toEqual([]);
});

test("protects an active launcher and reopens after an abrupt exit", async () => {
  const { root, id } = await create("review", "--count", "39");
  const active = await mkdtemp(join(root, "in-use-" + process.pid + "-"));
  await expect(node(cli, "clean", id)).rejects.toThrow(/Sandbox in use/);
  await removePath(active);
  await node(
    "--input-type=module",
    "--eval",
    `
    import { useSandbox } from ${JSON.stringify(folders)};
    await useSandbox(process.argv[1], () => process.exit(0));
    `,
    id
  );
  await node(cli, "verify", id);
  await node(cli, "clean", id);
  expect(await readdir(temp)).toEqual([]);
});

test("refuses foreign ownership and never follows a redirected Skills Folder", async () => {
  const { root, id } = await create("fresh");
  const other = await mkdtemp(join(temp, "loadout-sandbox-"));
  await writeFile(join(other, "keep"), "outside");
  const marker = "loadout-sandbox.json";
  const saved = JSON.parse(await readFile(join(root, marker), "utf8"));
  await expect(node(cli, "clean", other.slice(-6))).rejects.toThrow(
    /Missing sandbox ownership/
  );
  await writeFile(
    join(other, marker),
    JSON.stringify({ ...saved, root: other, repo: other })
  );
  const before = await filesIn(other);
  await expect(node(cli, "clean", other.slice(-6))).rejects.toThrow(
    /Not a sandbox/
  );
  // The same checkout can be addressed through another spelling.
  await writeFile(
    join(root, marker),
    JSON.stringify({ ...saved, repo: saved.repo + "/." })
  );
  await mkdir(join(root, "home", ".claude"));
  await linkFolder(other, join(root, "home", ".claude", "skills"));
  await expect(node(cli, "verify", id)).rejects.toThrow(/Unexpected link/);
  await node(cli, "clean", id);
  expect(await filesIn(other)).toEqual(before);
});

test("retains ownership when Windows refuses to delete the working directory", async () => {
  test.skip(process.platform !== "win32");
  const { root, id } = await create("fresh");
  await expect(
    node(
      "--input-type=module",
      "--eval",
      `
    import { cleanSandbox } from ${JSON.stringify(folders)};
    process.chdir(process.argv[1]);
    await cleanSandbox(process.argv[2]);
  `,
      root,
      id
    )
  ).rejects.toThrow(/EBUSY|EPERM|EACCES/);
  await expect(node(cli, "verify", id)).rejects.toThrow(/Incomplete sandbox/);
  await node(cli, "clean", id);
  expect(await readdir(temp)).toEqual([]);
});
