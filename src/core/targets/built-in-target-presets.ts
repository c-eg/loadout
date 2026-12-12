import type { BuiltInTargetId } from "../api";
import { hostPaths, type HostEnvironment } from "../host-environment";

export interface ResolvedTargetPaths {
  skillsFolder: string;
  detectionPaths: string[];
}

export interface BuiltInTargetPreset {
  id: BuiltInTargetId;
  name: string;
  sharedSkillsNote?: string;
  resolvePaths(host: HostEnvironment): ResolvedTargetPaths;
}

interface PathHelpers {
  join(...segments: string[]): string;
  home(...segments: string[]): string;
}

const windsurfReleaseChannels = [
  "windsurf",
  "windsurf-next",
  "windsurf-insiders",
];

const geminiCliExclusiveMarkers = [
  "projects.json",
  "tmp",
  "history",
  "settings.json",
  "installation_id",
  "state.json",
  "google_accounts.json",
  "trustedFolders.json",
  "oauth_creds.json",
  "gemini-credentials.json",
  "extensions",
];

function pathHelpersFor(host: HostEnvironment): PathHelpers {
  const { join } = hostPaths(host);
  return { join, home: (...segments) => join(host.homeDir, ...segments) };
}

function configDirPreset(
  id: BuiltInTargetId,
  name: string,
  resolveConfigDir: (paths: PathHelpers, env: HostEnvironment["env"]) => string
): BuiltInTargetPreset {
  return {
    id,
    name,
    resolvePaths(host) {
      const paths = pathHelpersFor(host);
      const configDir = resolveConfigDir(paths, host.env);
      return {
        skillsFolder: paths.join(configDir, "skills"),
        detectionPaths: [configDir],
      };
    },
  };
}

export const builtInTargetPresets: readonly BuiltInTargetPreset[] = [
  configDirPreset(
    "claude-code",
    "Claude Code",
    ({ home }, env) => env.CLAUDE_CONFIG_DIR ?? home(".claude")
  ),
  {
    id: "codex",
    name: "OpenAI Codex",
    sharedSkillsNote:
      "Also read by Cursor, GitHub Copilot, Gemini CLI, Devin / Windsurf, and OpenCode.",
    resolvePaths(host) {
      const { home } = pathHelpersFor(host);
      return {
        skillsFolder: home(".agents", "skills"),
        detectionPaths: [host.env.CODEX_HOME ?? home(".codex")],
      };
    },
  },
  {
    id: "cursor",
    name: "Cursor",
    resolvePaths(host) {
      const { home } = pathHelpersFor(host);
      return {
        skillsFolder: home(".cursor", "skills"),
        detectionPaths: [home(".cursor"), home(".grok")],
      };
    },
  },
  configDirPreset("github-copilot", "GitHub Copilot", ({ home }) =>
    home(".copilot")
  ),
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    resolvePaths(host) {
      const { join, home } = pathHelpersFor(host);
      const baseDir = host.env.GEMINI_CLI_HOME
        ? join(host.env.GEMINI_CLI_HOME, ".gemini")
        : home(".gemini");
      const detectionPaths = geminiCliExclusiveMarkers.map((marker) =>
        join(baseDir, marker)
      );
      if (host.platform === "darwin") {
        detectionPaths.push(home(".cache", ".gemini"));
      }
      return {
        skillsFolder: join(baseDir, "skills"),
        detectionPaths,
      };
    },
  },
  {
    id: "antigravity",
    name: "Google Antigravity",
    resolvePaths(host) {
      const { home } = pathHelpersFor(host);
      return {
        skillsFolder: home(".gemini", "config", "skills"),
        detectionPaths: [
          home(".gemini", "config"),
          home(".gemini", "antigravity"),
          home(".gemini", "antigravity-cli"),
          home(".gemini", "antigravity-ide"),
          home(".gemini", "bin"),
        ],
      };
    },
  },
  {
    id: "devin",
    name: "Devin / Windsurf",
    resolvePaths(host) {
      const { join, home } = pathHelpersFor(host);
      const configDir =
        host.platform === "win32"
          ? join(host.env.APPDATA ?? home("AppData", "Roaming"), "devin")
          : home(".config", "devin");
      const windsurfConfigDirs = windsurfReleaseChannels.map((channel) =>
        home(".codeium", channel)
      );
      return {
        skillsFolder: join(configDir, "skills"),
        detectionPaths: [configDir, ...windsurfConfigDirs],
      };
    },
  },
  configDirPreset(
    "opencode",
    "OpenCode",
    ({ join, home }, env) =>
      env.OPENCODE_CONFIG_DIR ??
      join(env.XDG_CONFIG_HOME ?? home(".config"), "opencode")
  ),
];
