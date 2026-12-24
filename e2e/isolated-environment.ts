import { join } from "node:path";

const strippedEnvVars = new Set([
  "ELECTRON_RUN_AS_NODE",
  "ELECTRON_RENDERER_URL",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  "GEMINI_CLI_HOME",
  "OPENCODE_CONFIG_DIR",
  "XDG_CONFIG_HOME",
  "LOADOUT_REAL_TARGETS",
  "LOADOUT_GITHUB_API_URL",
  "LOADOUT_GITHUB_RAW_URL",
  "LOADOUT_SCREENSHOT_GITHUB_GATEWAY",
]);

// Smoke and capture fixtures exercise normal detection against a temporary
// home. On Windows a differently cased variable can also redirect a Target.
export function isolatedElectronEnvironment(
  homeDir: string
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !strippedEnvVars.has(key.toUpperCase())) {
      env[key] = value;
    }
  }
  return {
    ...env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    APPDATA: join(homeDir, "AppData", "Roaming"),
    LOCALAPPDATA: join(homeDir, "AppData", "Local"),
    LOADOUT_REAL_TARGETS: "1",
    LOADOUT_HEADLESS: process.env.LOADOUT_HEADLESS ?? "1",
  };
}
