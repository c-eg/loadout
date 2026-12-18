import { homedir } from "node:os";
import { posix, win32, type PlatformPath } from "node:path";

export interface HostEnvironment {
  platform: NodeJS.Platform;
  homeDir: string;
  env: Readonly<Record<string, string | undefined>>;
  sandboxTargetsDir?: string;
}

export function currentHostEnvironment(): HostEnvironment {
  return { platform: process.platform, homeDir: homedir(), env: process.env };
}

export function hostPaths(host: HostEnvironment): PlatformPath {
  return host.platform === "win32" ? win32 : posix;
}
