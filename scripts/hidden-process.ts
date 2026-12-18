// oxlint-disable-next-line no-restricted-imports
import { execFile, execFileSync, execSync } from "node:child_process";
import { promisify } from "node:util";

export function runHidden(
  file: string,
  args: string[],
  timeout: number,
  env?: NodeJS.ProcessEnv
) {
  return promisify(execFile)(file, args, { windowsHide: true, timeout, env });
}

export function runGit(args: string[], cwd: string) {
  execFileSync("git", args, { cwd, stdio: "inherit", windowsHide: true });
}

export function buildWorktree(cwd: string) {
  const options = {
    cwd,
    stdio: "inherit" as const,
    env: { ...process.env, HUSKY: "0" },
    windowsHide: true,
  };
  execSync("pnpm install --frozen-lockfile --prefer-offline", options);
  execSync("pnpm build", options);
}
