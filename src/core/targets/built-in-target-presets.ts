import type { BuiltInTargetId } from "../api";
import { hostPaths, type HostEnvironment } from "../host-environment";

export interface SkillsFolderEnvOverride {
  envVar: string;
  defaultSkillsFolder: string;
}

export interface ResolvedTargetPaths {
  skillsFolder: string;
  detectionPaths: string[];
  skillsFolderEnvOverride?: SkillsFolderEnvOverride;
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

interface ResolvedConfigDir {
  configDir: string;
  envOverride?: { envVar: string; defaultConfigDir: string };
}

function configDirPreset(
  id: BuiltInTargetId,
  name: string,
  resolveConfigDir: (
    paths: PathHelpers,
    env: HostEnvironment["env"]
  ) => ResolvedConfigDir
): BuiltInTargetPreset {
  return {
    id,
    name,
    resolvePaths(host) {
      const paths = pathHelpersFor(host);
      const { configDir, envOverride } = resolveConfigDir(paths, host.env);
      return {
        skillsFolder: paths.join(configDir, "skills"),
        detectionPaths: [configDir],
        ...(envOverride
          ? {
              skillsFolderEnvOverride: {
                envVar: envOverride.envVar,
                defaultSkillsFolder: paths.join(
                  envOverride.defaultConfigDir,
                  "skills"
                ),
              },
            }
          : {}),
      };
    },
  };
}

export const builtInTargetPresets: readonly BuiltInTargetPreset[] = [
  configDirPreset("claude-code", "Claude Code", ({ home }, env) => {
    const defaultConfigDir = home(".claude");
    if (env.CLAUDE_CONFIG_DIR !== undefined) {
      return {
        configDir: env.CLAUDE_CONFIG_DIR,
        envOverride: { envVar: "CLAUDE_CONFIG_DIR", defaultConfigDir },
      };
    }
    return { configDir: defaultConfigDir };
  }),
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
  configDirPreset("github-copilot", "GitHub Copilot", ({ home }) => ({
    configDir: home(".copilot"),
  })),
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    resolvePaths(host) {
      const { join, home } = pathHelpersFor(host);
      const defaultBaseDir = home(".gemini");
      const baseDir = host.env.GEMINI_CLI_HOME
        ? join(host.env.GEMINI_CLI_HOME, ".gemini")
        : defaultBaseDir;
      const detectionPaths = geminiCliExclusiveMarkers.map((marker) =>
        join(baseDir, marker)
      );
      if (host.platform === "darwin") {
        detectionPaths.push(home(".cache", ".gemini"));
      }
      return {
        skillsFolder: join(baseDir, "skills"),
        detectionPaths,
        ...(host.env.GEMINI_CLI_HOME
          ? {
              skillsFolderEnvOverride: {
                envVar: "GEMINI_CLI_HOME",
                defaultSkillsFolder: join(defaultBaseDir, "skills"),
              },
            }
          : {}),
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
      const defaultWindowsConfigDir = join(home("AppData", "Roaming"), "devin");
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
        ...(host.platform === "win32" && host.env.APPDATA !== undefined
          ? {
              skillsFolderEnvOverride: {
                envVar: "APPDATA",
                defaultSkillsFolder: join(defaultWindowsConfigDir, "skills"),
              },
            }
          : {}),
      };
    },
  },
  configDirPreset("opencode", "OpenCode", ({ join, home }, env) => {
    const defaultConfigDir = join(home(".config"), "opencode");
    if (env.OPENCODE_CONFIG_DIR !== undefined) {
      return {
        configDir: env.OPENCODE_CONFIG_DIR,
        envOverride: { envVar: "OPENCODE_CONFIG_DIR", defaultConfigDir },
      };
    }
    if (env.XDG_CONFIG_HOME !== undefined) {
      return {
        configDir: join(env.XDG_CONFIG_HOME, "opencode"),
        envOverride: { envVar: "XDG_CONFIG_HOME", defaultConfigDir },
      };
    }
    return { configDir: defaultConfigDir };
  }),
];
