import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import path from "node:path";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const packageManager = manifest.packageManager;
if (typeof packageManager !== "string" || !packageManager.startsWith("pnpm@")) {
  throw new Error(
    `Expected a pnpm packageManager field in package.json, got ${String(packageManager)}.`
  );
}
const spec = packageManager.split("+")[0];

function findCachedNodeDir(major) {
  const toolCache = process.env.RUNNER_TOOL_CACHE;
  if (!toolCache) return undefined;
  const nodeRoot = path.join(toolCache, "node");
  if (!existsSync(nodeRoot)) return undefined;
  const prefix = `${major}.`;
  const versions = readdirSync(nodeRoot)
    .filter((entry) => entry.startsWith(prefix))
    .map((entry) => ({
      entry,
      parts: entry.split(".").map((part) => Number.parseInt(part, 10)),
    }))
    .filter(({ parts }) => parts.every((part) => Number.isFinite(part)))
    .toSorted(
      (a, b) =>
        (b.parts[0] ?? 0) - (a.parts[0] ?? 0) ||
        (b.parts[1] ?? 0) - (a.parts[1] ?? 0) ||
        (b.parts[2] ?? 0) - (a.parts[2] ?? 0)
    );
  for (const { entry } of versions) {
    const completeMarker = path.join(
      nodeRoot,
      entry,
      `${process.arch}.complete`
    );
    if (!existsSync(completeMarker)) continue;
    const archDir = path.join(nodeRoot, entry, process.arch);
    const binDir =
      process.platform === "win32" ? archDir : path.join(archDir, "bin");
    const binary = path.join(
      binDir,
      process.platform === "win32" ? "node.exe" : "node"
    );
    if (existsSync(binary)) {
      return binDir;
    }
  }
  return undefined;
}

if (process.argv[2] === "spec") {
  const nodeMajor = process.argv[3];
  const nodeBinDir = nodeMajor ? findCachedNodeDir(nodeMajor) : undefined;
  if (nodeBinDir && process.env.GITHUB_PATH) {
    appendFileSync(process.env.GITHUB_PATH, `${nodeBinDir}\n`);
    console.log(`Using cached Node at ${nodeBinDir}`);
  }
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `spec=${spec}\nnode_found=${nodeBinDir ? "true" : "false"}\n`
    );
  } else {
    console.log(spec);
  }
  process.exit(0);
}

const pnpmDir = process.env.PNPM_DIR;
if (!pnpmDir) {
  throw new Error("PNPM_DIR environment variable is required.");
}

const pnpmCli = path.join(pnpmDir, "node_modules", "pnpm", "bin", "pnpm.cjs");
if (!existsSync(pnpmCli)) {
  mkdirSync(pnpmDir, { recursive: true });
  const npmCli = path.join(
    path.dirname(process.execPath),
    process.platform === "win32"
      ? "node_modules/npm/bin/npm-cli.js"
      : "../lib/node_modules/npm/bin/npm-cli.js"
  );
  const npmEnv = { ...process.env };
  delete npmEnv.npm_config_store_dir;
  delete npmEnv.npm_config_manage_package_manager_versions;
  execFileSync(
    process.execPath,
    [
      npmCli,
      "install",
      "--prefix",
      pnpmDir,
      "--no-audit",
      "--no-fund",
      "--ignore-scripts",
      "--loglevel=error",
      spec,
    ],
    { stdio: "inherit", env: npmEnv }
  );
}

if (process.env.GITHUB_PATH) {
  appendFileSync(
    process.env.GITHUB_PATH,
    `${path.join(pnpmDir, "node_modules", ".bin")}\n`
  );
}

execFileSync(
  process.execPath,
  [pnpmCli, "install", "--frozen-lockfile", "--prefer-offline"],
  { stdio: "inherit" }
);
