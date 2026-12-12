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

interface PathHelpers {
  join(...segments: string[]): string;
  home(...segments: string[]): string;
}

const windsurfReleaseChannels = ['windsurf', 'windsurf-next', 'windsurf-insiders'];

function pathHelpersFor(host: HostEnvironment): PathHelpers {
  const { join } = host.platform === 'win32' ? win32 : posix;
  return { join, home: (...segments) => join(host.homeDir, ...segments) };
}

function configDirPreset(
  id: string,
  name: string,
  resolveConfigDir: (paths: PathHelpers, env: HostEnvironment['env']) => string,
): BuiltInTargetPreset {
  return {
    id,
    name,
    resolvePaths(host) {
      const paths = pathHelpersFor(host);
      const configDir = resolveConfigDir(paths, host.env);
      return { skillsDir: paths.join(configDir, 'skills'), toolConfigDirs: [configDir] };
    },
  };
}

export const builtInTargetPresets: readonly BuiltInTargetPreset[] = [
  configDirPreset(
    'claude-code',
    'Claude Code',
    ({ home }, env) => env.CLAUDE_CONFIG_DIR ?? home('.claude'),
  ),
  {
    id: 'codex',
    name: 'OpenAI Codex',
    resolvePaths(host) {
      const { home } = pathHelpersFor(host);
      return {
        skillsDir: home('.agents', 'skills'),
        toolConfigDirs: [host.env.CODEX_HOME ?? home('.codex')],
      };
    },
  },
  configDirPreset('cursor', 'Cursor', ({ home }) => home('.cursor')),
  configDirPreset('github-copilot', 'GitHub Copilot', ({ home }) => home('.copilot')),
  configDirPreset('gemini-cli', 'Gemini CLI', ({ join, home }, env) =>
    env.GEMINI_CLI_HOME ? join(env.GEMINI_CLI_HOME, '.gemini') : home('.gemini'),
  ),
  {
    id: 'antigravity',
    name: 'Google Antigravity',
    resolvePaths(host) {
      const { home } = pathHelpersFor(host);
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
      const { join, home } = pathHelpersFor(host);
      const configDir =
        host.platform === 'win32'
          ? join(host.env.APPDATA ?? home('AppData', 'Roaming'), 'devin')
          : home('.config', 'devin');
      const windsurfConfigDirs = windsurfReleaseChannels.map((channel) => home('.codeium', channel));
      return {
        skillsDir: join(configDir, 'skills'),
        toolConfigDirs: [configDir, ...windsurfConfigDirs],
      };
    },
  },
  configDirPreset('opencode', 'OpenCode', ({ join, home }, env) =>
    join(env.XDG_CONFIG_HOME ?? home('.config'), 'opencode'),
  ),
];
