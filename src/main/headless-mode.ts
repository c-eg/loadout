export interface HeadlessLaunchContext {
  isPackaged: boolean;
  env: Readonly<Record<string, string | undefined>>;
  isPlaywright: boolean;
}

const playwrightHookKey = "__playwright_run";
const automatedShellEnvVars = [
  "CI",
  "ANTIGRAVITY_AGENT",
  "CLAUDECODE",
  "CODEX_CI",
  "CODEX_THREAD_ID",
] as const;

function isTruthyEnv(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();

  return (
    normalized !== undefined &&
    normalized !== "" &&
    normalized !== "0" &&
    normalized !== "false"
  );
}

export function isPlaywrightElectron(
  globalObject: Readonly<Record<string, unknown>> = globalThis as Readonly<
    Record<string, unknown>
  >
): boolean {
  return typeof globalObject[playwrightHookKey] === "function";
}

export function isHeadlessLaunch(context: HeadlessLaunchContext): boolean {
  if (context.isPackaged) {
    return false;
  }

  const setting = context.env.LOADOUT_HEADLESS?.trim().toLowerCase();

  if (setting === "1" || setting === "true") {
    return true;
  }

  if (setting === "0" || setting === "false") {
    return false;
  }

  if (context.isPlaywright) {
    return true;
  }

  return automatedShellEnvVars.some((name) => isTruthyEnv(context.env[name]));
}
