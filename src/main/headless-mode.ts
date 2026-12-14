export interface HeadlessLaunchContext {
  isPackaged: boolean;
  env: Readonly<Record<string, string | undefined>>;
  isPlaywright: boolean;
}

const playwrightHookKey = "__playwright_run";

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
  return context.isPlaywright;
}
