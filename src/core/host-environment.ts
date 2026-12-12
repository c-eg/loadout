import { homedir } from 'node:os';

export interface HostEnvironment {
  platform: NodeJS.Platform;
  homeDir: string;
  env: Readonly<Record<string, string | undefined>>;
}

export function currentHostEnvironment(): HostEnvironment {
  return { platform: process.platform, homeDir: homedir(), env: process.env };
}
