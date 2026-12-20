import type { BuiltInTargetId } from "../api";
import { hostPaths, type HostEnvironment } from "../host-environment";

export type SkillsFolderEnvVar =
  | "CLAUDE_CONFIG_DIR"
  | "GEMINI_CLI_HOME"
  | "OPENCODE_CONFIG_DIR"
  | "XDG_CONFIG_HOME";

export interface SkillsFolderEnvOverride {
  envVar: SkillsFolderEnvVar;
  defaultSkillsFolder: string;
}

export interface ResolvedTargetPaths {
  skillsFolder: string;
  // In the development sandbox this path is protected from writes.
  realSkillsFolder?: string;
  detectionPaths: string[];
  skillsFolderEnvOverride?: SkillsFolderEnvOverride;
}

export interface BuiltInTargetPreset {
  id: BuiltInTargetId;
  name: string;
  sharedSkillsNote?: string;
  toolOwnedFolders?: readonly string[];
  resolvePaths(host: HostEnvironment): ResolvedTargetPaths;
}

export interface ResolvedBuiltInTarget {
  preset: BuiltInTargetPreset;
  paths: ResolvedTargetPaths;
}

interface PathHelpers {
  join(...segments: string[]): string;
  home(...segments: string[]): string;
}

interface ResolvedConfigDir {
  configDir: string;
  skillsFolderEnvOverride?: SkillsFolderEnvOverride;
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

function buildTargetPaths(
  skillsFolder: string,
  detectionPaths: string[],
  skillsFolderEnvOverride?: SkillsFolderEnvOverride
): ResolvedTargetPaths {
  return skillsFolderEnvOverride
    ? { skillsFolder, detectionPaths, skillsFolderEnvOverride }
    : { skillsFolder, detectionPaths };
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
      const { configDir, skillsFolderEnvOverride } = resolveConfigDir(
        paths,
        host.env
      );
      return buildTargetPaths(
        paths.join(configDir, "skills"),
        [configDir],
        skillsFolderEnvOverride
      );
    },
  };
}

export const builtInTargetPresets: readonly BuiltInTargetPreset[] = [
  {
    ...configDirPreset("claude-code", "Claude Code", ({ home }, env) => {
      const defaultConfigDir = home(".claude");
      if (env.CLAUDE_CONFIG_DIR !== undefined) {
        return {
          configDir: env.CLAUDE_CONFIG_DIR,
          skillsFolderEnvOverride: {
            envVar: "CLAUDE_CONFIG_DIR",
            defaultSkillsFolder: home(".claude", "skills"),
          },
        };
      }
      return { configDir: defaultConfigDir };
    }),
    toolOwnedFolders: ["synced"],
  },
  {
    id: "codex",
    name: "OpenAI Codex",
    sharedSkillsNote:
      "Skills installed for OpenAI Codex are also visible to Cursor, GitHub Copilot, Gemini CLI, Devin / Windsurf, and OpenCode, even if you don't select them.",
    resolvePaths(host) {
      const { home } = pathHelpersFor(host);
      return buildTargetPaths(home(".agents", "skills"), [
        host.env.CODEX_HOME ?? home(".codex"),
      ]);
    },
  },
  {
    id: "cursor",
    name: "Cursor",
    resolvePaths(host) {
      const { home } = pathHelpersFor(host);
      return buildTargetPaths(home(".cursor", "skills"), [
        home(".cursor"),
        home(".grok"),
      ]);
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
      return buildTargetPaths(
        join(baseDir, "skills"),
        detectionPaths,
        host.env.GEMINI_CLI_HOME
          ? {
              envVar: "GEMINI_CLI_HOME",
              defaultSkillsFolder: join(defaultBaseDir, "skills"),
            }
          : undefined
      );
    },
  },
  {
    id: "antigravity",
    name: "Google Antigravity",
    resolvePaths(host) {
      const { home } = pathHelpersFor(host);
      return buildTargetPaths(home(".gemini", "config", "skills"), [
        home(".gemini", "config"),
        home(".gemini", "antigravity"),
        home(".gemini", "antigravity-cli"),
        home(".gemini", "antigravity-ide"),
        home(".gemini", "bin"),
      ]);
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
      return buildTargetPaths(join(configDir, "skills"), [
        configDir,
        ...windsurfConfigDirs,
      ]);
    },
  },
  configDirPreset("opencode", "OpenCode", ({ join, home }, env) => {
    const defaultConfigDir = join(home(".config"), "opencode");
    const defaultSkillsFolder = join(defaultConfigDir, "skills");
    if (env.OPENCODE_CONFIG_DIR !== undefined) {
      return {
        configDir: env.OPENCODE_CONFIG_DIR,
        skillsFolderEnvOverride: {
          envVar: "OPENCODE_CONFIG_DIR",
          defaultSkillsFolder,
        },
      };
    }
    if (env.XDG_CONFIG_HOME !== undefined) {
      return {
        configDir: join(env.XDG_CONFIG_HOME, "opencode"),
        skillsFolderEnvOverride: {
          envVar: "XDG_CONFIG_HOME",
          defaultSkillsFolder,
        },
      };
    }
    return { configDir: defaultConfigDir };
  }),
];

export function isToolOwnedFolder(
  targetId: BuiltInTargetId,
  folderName: string
): boolean {
  const preset = builtInTargetPresets.find((entry) => entry.id === targetId);
  return preset?.toolOwnedFolders?.includes(folderName) ?? false;
}
