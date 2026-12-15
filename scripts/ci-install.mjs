import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const packageManager = manifest.packageManager;
if (typeof packageManager !== "string" || !packageManager.startsWith("pnpm@")) {
  throw new Error(
    `Expected a pnpm packageManager field in package.json, got ${String(packageManager)}.`
  );
}
const spec = packageManager.split("+")[0];

if (process.argv[2] === "spec") {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `spec=${spec}\n`);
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
