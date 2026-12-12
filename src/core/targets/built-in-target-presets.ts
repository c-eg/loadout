import { posix, win32 } from 'node:path';
import type { HostEnvironment } from '../host-environment';

export interface ResolvedTargetPaths {
  skillsDir: string;
  toolConfigDirs: string[];
}

export interface BuiltInTargetPreset {
  id: string;
  name: string;
  resolvePaths(host: HostEnvironment): ResolvedTargetPaths;
}

function hostPaths(host: HostEnvironment) {
  const { join } = host.platform === 'win32' ? win32 : posix;
  const home = (...segments: string[]) => join(host.homeDir, ...segments);
  const windowsAppData = host.env.APPDATA ?? home('AppData', 'Roaming');
  return { join, home, windowsAppData };
}

function homeDotDirPreset(id: string, name: string, dotDir: string): BuiltInTargetPreset {
  return {
    id,
    name,
    resolvePaths(host) {
      const { join, home } = hostPaths(host);
      const configDir = home(dotDir);
      return { skillsDir: join(configDir, 'skills'), toolConfigDirs: [configDir] };
    },
  };
}

export const builtInTargetPresets: readonly BuiltInTargetPreset[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    resolvePaths(host) {
      const { join, home } = hostPaths(host);
      const configDir = host.env.CLAUDE_CONFIG_DIR ?? home('.claude');
      return { skillsDir: join(configDir, 'skills'), toolConfigDirs: [configDir] };
    },
  },
  {
    id: 'codex',
    name: 'OpenAI Codex',
    resolvePaths(host) {
      const { home } = hostPaths(host);
      return { skillsDir: home('.agents', 'skills'), toolConfigDirs: [home('.codex')] };
    },
  },
  homeDotDirPreset('cursor', 'Cursor', '.cursor'),
  homeDotDirPreset('github-copilot', 'GitHub Copilot', '.copilot'),
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    resolvePaths(host) {
      const { join } = hostPaths(host);
      const configDir = join(host.env.GEMINI_CLI_HOME ?? host.homeDir, '.gemini');
      return { skillsDir: join(configDir, 'skills'), toolConfigDirs: [configDir] };
    },
  },
  {
    id: 'antigravity',
    name: 'Google Antigravity',
    resolvePaths(host) {
      const { home } = hostPaths(host);
      return {
        skillsDir: home('.gemini', 'config', 'skills'),
        toolConfigDirs: [
          home('.gemini', 'config'),
          home('.gemini', 'antigravity'),
          home('.gemini', 'antigravity-cli'),
        ],
      };
    },
  },
  {
    id: 'devin',
    name: 'Devin / Windsurf',
    resolvePaths(host) {
      const { join, home, windowsAppData } = hostPaths(host);
      const configDir =
        host.platform === 'win32' ? join(windowsAppData, 'devin') : home('.config', 'devin');
      return {
        skillsDir: join(configDir, 'skills'),
        toolConfigDirs: [configDir, home('.codeium', 'windsurf')],
      };
    },
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    resolvePaths(host) {
      const { join, home } = hostPaths(host);
      const configDir = join(host.env.XDG_CONFIG_HOME ?? home('.config'), 'opencode');
      return { skillsDir: join(configDir, 'skills'), toolConfigDirs: [configDir] };
    },
  },
];
