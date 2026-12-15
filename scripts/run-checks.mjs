import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";

const require = createRequire(import.meta.url);
const cacheDir = path.resolve("node_modules/.cache/loadout");
const tscCacheDir = path.join(cacheDir, "tsc");
const prettierCachePath = path.join(cacheDir, "prettier");

function bin(pkg, name = pkg) {
  const manifestPath = require.resolve(`${pkg}/package.json`);
  const manifest = require(manifestPath);
  const relativePath =
    typeof manifest.bin === "string" ? manifest.bin : manifest.bin[name];
  if (!relativePath) {
    throw new Error(`Could not resolve binary "${name}" from ${pkg}.`);
  }
  return path.join(path.dirname(manifestPath), relativePath);
}

function typecheckTask(name, tsconfig) {
  const tool =
    name === "typecheck:node" ? bin("typescript", "tsc") : bin("vue-tsc");
  return {
    name,
    args: [
      tool,
      "--noEmit",
      "-p",
      tsconfig,
      "--incremental",
      "--tsBuildInfoFile",
      path.join(tscCacheDir, `${name.replace(":", "-")}.tsbuildinfo`),
    ],
  };
}

function getTasks(mode) {
  // Longest tasks first so bounded concurrency doesn't leave a slow tail.
  const typecheckTasks = [
    typecheckTask("typecheck:web-test", "tsconfig.web.test.json"),
    typecheckTask("typecheck:node", "tsconfig.node.json"),
    typecheckTask("typecheck:web", "tsconfig.web.json"),
  ];
  const staticTasks = [
    ...typecheckTasks,
    {
      name: "format",
      args: [
        bin("prettier"),
        "--ignore-unknown",
        "--cache",
        "--cache-strategy",
        "content",
        "--cache-location",
        prettierCachePath,
        "--check",
        ".",
      ],
    },
    { name: "lint", args: [bin("oxlint"), "--deny-warnings"] },
  ];
  if (mode === "typecheck") {
    mkdirSync(tscCacheDir, { recursive: true });
    return typecheckTasks;
  }
  if (mode === "static") {
    mkdirSync(tscCacheDir, { recursive: true });
    return staticTasks;
  }
  if (mode === "check") {
    mkdirSync(tscCacheDir, { recursive: true });
    return [{ name: "test", args: [bin("vitest"), "run"] }, ...staticTasks];
  }
  if (mode === "prepare-e2e") {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    return [
      {
        name: "electron:download",
        args: ["--eval", "require('electron')"],
        env,
      },
      { name: "build", args: [bin("electron-vite"), "build"], env },
    ];
  }
  throw new Error(
    `Unknown mode "${mode}". Expected "check", "static", "typecheck", or "prepare-e2e".`
  );
}

function runTask(task) {
  return new Promise((resolve) => {
    const startedAt = performance.now();
    const chunks = [];
    const child = spawn(process.execPath, task.args, {
      env: task.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => chunks.push(chunk));
    let settled = false;
    const finish = (ok, output) => {
      if (settled) return;
      settled = true;
      const elapsedSeconds = ((performance.now() - startedAt) / 1000).toFixed(
        2
      );
      const status = ok ? "PASS" : "FAIL";
      const header = `[${status}] ${task.name} (${elapsedSeconds}s)`;
      if (ok) {
        console.log(header);
        if (task.name === "test" && output) {
          console.log(output);
        }
      } else {
        console.error(header);
        if (output) {
          console.error(output);
        }
      }
      resolve(ok);
    };
    child.on("error", (error) => finish(false, error.message));
    child.on("close", (code, signal) => {
      const output = Buffer.concat(chunks).toString("utf8").trim();
      finish(code === 0 && signal === null, output);
    });
  });
}

async function runWithConcurrency(tasks, limit) {
  const results = Array.from({ length: tasks.length }, () => false);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < tasks.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await runTask(tasks[index]);
    }
  }
  const workerCount = Math.min(Math.max(1, limit), tasks.length);
  await Promise.all(Array.from({ length: workerCount }, worker));
  return results;
}

const mode = process.argv[2] ?? "check";
const startedAt = performance.now();
const results = await runWithConcurrency(
  getTasks(mode),
  availableParallelism()
);
const totalSeconds = ((performance.now() - startedAt) / 1000).toFixed(2);
const failed = results.filter((ok) => !ok).length;

if (failed > 0) {
  console.error(`${failed} ${mode} task(s) failed in ${totalSeconds}s.`);
  process.exit(1);
}
console.log(`All ${results.length} ${mode} tasks passed in ${totalSeconds}s.`);
