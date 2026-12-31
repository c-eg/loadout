// electron-vite accepts both --mode value and --mode=value.
const takesValue = new Set([
  "-c",
  "--config",
  "-l",
  "--logLevel",
  "-f",
  "--filter",
  "-m",
  "--mode",
  "--outDir",
  "--remoteDebuggingPort",
]);

// A leading separator can also introduce Electron switches like --inspect.
const launchOptions = new Set([
  ...takesValue,
  "--fixture",
  "--entry",
  "-w",
  "--watch",
  "--clearScreen",
  "--ignoreConfigWarning",
  "--sourcemap",
  "--noSandbox",
  "--rendererOnly",
  "-d",
  "--debug",
  "--inspectBrk",
  "-h",
  "--help",
  "-v",
  "--version",
]);

function isLaunchOption(arg: string) {
  return !arg.startsWith("-") || launchOptions.has(arg.replace(/=.*/, ""));
}

/** Extract Loadout's launch choice and leave Vite flags and Electron arguments intact. */
export function devArguments(input: string[]) {
  const args: string[] = [];
  const choices: string[] = [];
  // pnpm 10 forwards the separator in pnpm dev -- first-launch.
  const start =
    input[0] === "--" && input[1] && isLaunchOption(input[1]) ? 1 : 0;

  for (let i = start; i < input.length; i++) {
    const arg = input[i];

    if (!arg) {
      continue;
    }

    if (arg === "--") {
      args.push(...input.slice(i));
      break;
    }

    if (arg === "--entry" || arg.startsWith("--entry=")) {
      throw new Error(
        "The development sandbox supplies the Electron entry point."
      );
    }

    if (arg === "--fixture" || !arg.startsWith("-")) {
      choices.push(arg);
      continue;
    }

    args.push(arg);
    const next = input[i + 1];

    if (
      next &&
      !next.startsWith("-") &&
      (takesValue.has(arg) ||
        ["--debug", "-d"].includes(arg) ||
        (["--inspect", "--inspectBrk"].includes(arg) && /^\d+$/.test(next)))
    ) {
      args.push(next);
      i++;
    }
  }

  return { args, choice: choices.length ? choices.join(" ") : undefined };
}
