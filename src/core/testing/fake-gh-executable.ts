import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  access,
  chmod,
  copyFile,
  link,
  mkdir,
  readFile,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

// The screenshot script runs this file in plain Node, so keep it free of
// imports from the rest of Loadout.

export interface FakeGhState {
  version: string;
  // The token of each signed-in account.
  tokens: Record<string, string>;
  active?: string;
  // Printed to stderr, along with a token or in place of one.
  warning?: string;
  failure?: string;
  // Doesn't answer for as long as this is set.
  waiting?: boolean;
}

export interface FakeGhCall {
  args: string[];
  env: Record<string, string>;
  // Which variables that could choose another account are set. Their values can
  // be real tokens, so they are never written down.
  overrides: string[];
  stdin: string;
}

const signedIn: FakeGhState = {
  version: "2.108.0",
  tokens: { octocat: "gho_fixture" },
  active: "octocat",
};

// Answers like pkg/cmd/auth/token/token.go in cli/cli.
const script = `
const { appendFileSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
function readState() {
  try {
    return JSON.parse(readFileSync(join(__dirname, "state.json"), "utf8"));
  } catch {
    // A test is just writing it.
    return { waiting: true };
  }
}
let state = readState();
while (state.waiting) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  state = readState();
}
const env = Object.fromEntries(
  ["GH_CONFIG_DIR", "GH_PROMPT_DISABLED", "GH_NO_UPDATE_NOTIFIER", "GH_PAGER", "NO_COLOR"]
    .filter((name) => name in process.env)
    .map((name) => [name, process.env[name]])
);
const overrides = ["GH_TOKEN", "GITHUB_TOKEN", "GH_HOST"].filter((name) => name in process.env);
let stdin = "";
try {
  // Hangs unless there is nothing to read.
  stdin = readFileSync(0, "utf8");
} catch {}
appendFileSync(join(__dirname, "calls.jsonl"), JSON.stringify({ args, env, overrides, stdin }) + "\\n");
function fail(message) {
  process.stderr.write(message + "\\n");
  process.exit(1);
}
if (args.join(" ") === "--version") {
  process.stdout.write("gh version " + state.version + " (2026-12-16)\\nhttps://github.com/cli/cli/releases/tag/v" + state.version + "\\n");
} else if (args.slice(0, 4).join(" ") === "auth token --hostname github.com") {
  if (state.failure) fail(state.failure);
  const user = args[4] === "--user" ? args[5] : undefined;
  const token = state.tokens[user ?? state.active];
  if (!token) fail("no oauth token found for github.com" + (user ? " account " + user : ""));
  if (state.warning) process.stderr.write(state.warning + "\\n");
  process.stdout.write(token + "\\n");
} else fail("unknown command");
`;

// Node can't start a script as a program on Windows, only an executable.
const shim = `
using System.Diagnostics;
using System.IO;
class Shim {
  static int Main(string[] args) {
    string folder = Path.GetDirectoryName(Process.GetCurrentProcess().MainModule.FileName);
    string line = "\\"" + Path.Combine(folder, "fake-gh.cjs") + "\\"";
    foreach (string arg in args) line += " \\"" + arg + "\\"";
    var start = new ProcessStartInfo(File.ReadAllText(Path.Combine(folder, "node.txt")), line);
    start.UseShellExecute = false;
    using (var node = Process.Start(start)) {
      node.WaitForExit();
      return node.ExitCode;
    }
  }
}
`;

// Built once with the compiler that ships with Windows.
async function buildShim(): Promise<string> {
  const cache = resolve(import.meta.dirname, "../../../node_modules/.cache");
  const hash = createHash("sha1").update(shim).digest("hex").slice(0, 12);
  const built = join(cache, `loadout-fake-gh-${hash}.exe`);

  try {
    await access(built);

    return built;
  } catch {
    // Not built yet.
  }

  await mkdir(cache, { recursive: true });
  const staging = join(cache, `loadout-fake-gh-${randomUUID()}`);
  await writeFile(`${staging}.cs`, shim);
  await promisify(execFile)(
    join(
      process.env.WINDIR ?? "C:\\Windows",
      "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    ),
    ["/nologo", "/target:exe", `/out:${staging}.exe`, `${staging}.cs`],
    { windowsHide: true }
  );
  // Another test can have built the same one meanwhile.
  await link(`${staging}.exe`, built).catch(() => access(built));

  for (const extra of [".cs", ".exe"]) {
    await unlink(staging + extra).catch(() => {});
  }

  return built;
}

export type FakeGh = Awaited<ReturnType<typeof installFakeGh>>;

// Puts a program named gh in a folder. What it answers can change at any time.
export async function installFakeGh(
  folder: string,
  initial: Partial<FakeGhState> = {}
) {
  await mkdir(folder, { recursive: true });
  let state = { ...signedIn, ...initial };

  async function set(next: Partial<FakeGhState>) {
    state = { ...state, ...next };
    await writeFile(join(folder, "state.json"), JSON.stringify(state));
  }

  await set({});
  await writeFile(join(folder, "calls.jsonl"), "");
  const program = join(folder, "fake-gh.cjs");
  await writeFile(program, script);

  if (process.platform === "win32") {
    await writeFile(join(folder, "node.txt"), process.execPath);
    await copyFile(await buildShim(), join(folder, "gh.exe"));
  } else {
    const launcher = join(folder, "gh");
    await writeFile(
      launcher,
      `#!/bin/sh\nexec '${process.execPath}' '${program}' "$@"\n`
    );
    await chmod(launcher, 0o755);
  }

  return {
    folder,
    set,
    async calls(): Promise<FakeGhCall[]> {
      const lines = await readFile(join(folder, "calls.jsonl"), "utf8");

      return lines
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as FakeGhCall);
    },
  };
}
