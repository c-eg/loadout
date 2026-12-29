import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { oldestGitHubCli } from "../../shared/github-cli";
import type { GitHubCliSetup } from "../api";
import { hostPaths, type HostEnvironment } from "../host-environment";

export type GitHubCliAnswer =
  | { kind: "token"; token: string }
  | GitHubCliSetup
  // Someone may be signed in, but not as the account Loadout asked for.
  | { kind: "account-missing" }
  | { kind: "failed" };

// The GitHub CLI on this computer. Loadout only ever reads from it.
export interface GitHubCli {
  // The active github.com account's token, or that of the account named.
  readToken(login?: string): Promise<GitHubCliAnswer>;
}

// GitHub CLI can take a minute to unlock a keychain. Ending it while it
// refreshes a token loses the user's sign-in.
const timeoutMs = 120_000;

// Ignore host and token overrides so GitHub CLI uses the signed-in account on
// github.com.
const ignoredVariables = ["GH_TOKEN", "GITHUB_TOKEN", "GH_HOST"];
const quietVariables = {
  GH_PROMPT_DISABLED: "1",
  GH_NO_UPDATE_NOTIFIER: "1",
  GH_PAGER: "",
  NO_COLOR: "1",
};

function quietEnvironment(env: HostEnvironment["env"]) {
  const replaced = new Set([
    ...ignoredVariables,
    ...Object.keys(quietVariables),
  ]);
  const kept = Object.entries(env).filter(
    ([name]) => !replaced.has(name.toUpperCase())
  );

  return { ...Object.fromEntries(kept), ...quietVariables };
}

// Windows ignores letter case in variable names, unlike a copy of them.
function readVariable({ platform, env }: HostEnvironment, name: string) {
  if (platform !== "win32") {
    return env[name];
  }

  return Object.entries(env).find(
    ([key]) => key.toLowerCase() === name.toLowerCase()
  )?.[1];
}

// Where installers and package managers put it. An app opened from the desktop
// may not have the PATH that a terminal does.
function usualFolders(host: HostEnvironment): string[] {
  const { join } = hostPaths(host);

  function home(...path: string[]) {
    return join(host.homeDir, ...path);
  }

  if (host.platform === "win32") {
    function within(variable: string, ...path: string[]) {
      const folder = readVariable(host, variable);

      return folder ? [join(folder, ...path)] : [];
    }

    return [
      ...within("ProgramFiles", "GitHub CLI"),
      ...within("ProgramW6432", "GitHub CLI"),
      ...within("ProgramFiles(x86)", "GitHub CLI"),
      ...within("LOCALAPPDATA", "Microsoft", "WinGet", "Links"),
      ...within("ProgramData", "chocolatey", "bin"),
      home("scoop", "shims"),
    ];
  }

  const own = [home(".local", "bin"), home(".nix-profile", "bin")];

  if (host.platform === "darwin") {
    return [...own, "/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"];
  }

  return [
    ...own,
    home(".linuxbrew", "bin"),
    "/home/linuxbrew/.linuxbrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/snap/bin",
  ];
}

async function isProgram(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);

    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function findPrograms(host: HostEnvironment): Promise<string[]> {
  const { delimiter, isAbsolute, join } = hostPaths(host);
  const onPath = (readVariable(host, "PATH") ?? "")
    .split(delimiter)
    .map((folder) => folder.replace(/^"(.*)"$/, "$1"))
    // Anything else depends on the folder Loadout was started in.
    .filter((folder) => isAbsolute(folder));
  const name = host.platform === "win32" ? "gh.exe" : "gh";
  const paths = new Set(
    [...onPath, ...usualFolders(host)].map((folder) => join(folder, name))
  );
  const programs: string[] = [];

  for (const path of paths) {
    if (await isProgram(path)) {
      programs.push(path);
    }
  }

  return programs;
}

interface Finished {
  code: number | null;
  stdout: string;
  stderr: string;
}

function run(
  program: string,
  args: string[],
  env: NodeJS.ProcessEnv
): Promise<Finished> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: timeoutMs,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      stdout += text;
    });
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      stderr += text;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

type Program =
  { kind: "ready"; path: string } | Exclude<GitHubCliAnswer, { kind: "token" }>;

async function lookAt(path: string, env: NodeJS.ProcessEnv): Promise<Program> {
  const { code, stdout } = await run(path, ["--version"], env);
  const [, version, major, minor] =
    /^gh version ((\d+)\.(\d+)\.\d+)/m.exec(stdout) ?? [];

  if (code !== 0 || !version) {
    return { kind: "failed" };
  }

  const newer = Number(major) - oldestGitHubCli.major;

  return newer > 0 || (newer === 0 && Number(minor) >= oldestGitHubCli.minor)
    ? { kind: "ready", path }
    : { kind: "outdated", version };
}

// An old one from the system can come before the one a terminal uses, so look
// for any that will do.
async function findSupported(
  host: HostEnvironment,
  env: NodeJS.ProcessEnv
): Promise<Program> {
  let unusable: Program | undefined;

  for (const path of await findPrograms(host)) {
    const program = await lookAt(path, env).catch((): Program => {
      return { kind: "failed" };
    });

    if (program.kind === "ready") {
      return program;
    }

    if (unusable?.kind !== "outdated") {
      unusable = program;
    }
  }

  return unusable ?? { kind: "missing" };
}

export function createGitHubCli(host: HostEnvironment): GitHubCli {
  return {
    async readToken(login) {
      const env = quietEnvironment(host.env);
      const program = await findSupported(host, env);

      if (program.kind !== "ready") {
        return program;
      }

      const account = login === undefined ? [] : ["--user", login];

      try {
        const { code, stdout, stderr } = await run(
          program.path,
          ["auth", "token", "--hostname", "github.com", ...account],
          env
        );
        const token = stdout.trim();

        // GitHub CLI also warns about tokens that expire, so only its exit code
        // counts. A line break could expose the token in a header error.
        if (code === 0) {
          return /^[\x21-\x7e]+$/.test(token)
            ? { kind: "token", token }
            : { kind: "failed" };
        }

        if (/no oauth token found|has expired/i.test(stderr)) {
          return { kind: login ? "account-missing" : "signed-out" };
        }
      } catch {
        // GitHub CLI may have been removed or replaced since the version check.
      }

      return { kind: "failed" };
    },
  };
}
