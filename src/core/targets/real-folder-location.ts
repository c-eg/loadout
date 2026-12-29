import { lstat, readlink, realpath } from "node:fs/promises";
import type { PlatformPath } from "node:path";
import { hostPaths, type HostEnvironment } from "../host-environment";

declare const lexicalPathKeyBrand: unique symbol;
declare const realPathKeyBrand: unique symbol;

export type LexicalPathKey = string & {
  readonly [lexicalPathKeyBrand]: true;
};
export type RealPathKey = string & {
  readonly [realPathKeyBrand]: true;
};

export interface FolderLocation {
  displayPath: string;
  lexicalKey: LexicalPathKey;
  realKey: RealPathKey;
}

export interface FolderLocationResolver {
  readonly paths: PlatformPath;
  resolve(rawPath: string): Promise<FolderLocation>;
  toLexicalKey(rawPath: string): LexicalPathKey;
}

const MAX_SYMLINK_HOPS = 40;

function isCaseInsensitivePlatform(platform: NodeJS.Platform): boolean {
  return platform === "win32" || platform === "darwin";
}

function stripWindowsExtendedPrefix(filePath: string): string {
  if (filePath.startsWith("\\\\?\\UNC\\")) {
    return `\\\\${filePath.slice("\\\\?\\UNC\\".length)}`;
  }

  if (filePath.startsWith("\\\\?\\")) {
    return filePath.slice("\\\\?\\".length);
  }

  return filePath;
}

function stripTrailingSeparators(
  filePath: string,
  paths: PlatformPath
): string {
  const { root } = paths.parse(filePath);
  let end = filePath.length;

  while (
    end > root.length &&
    (filePath[end - 1] === paths.sep || filePath[end - 1] === "/")
  ) {
    end -= 1;
  }

  return filePath.slice(0, end);
}

function normalizeLocation(filePath: string, paths: PlatformPath): string {
  return stripTrailingSeparators(
    paths.normalize(stripWindowsExtendedPrefix(filePath)),
    paths
  );
}

function foldCase(filePath: string, caseInsensitive: boolean): string {
  return caseInsensitive ? filePath.toLowerCase() : filePath;
}

function withTrailingSeparator(filePath: string, paths: PlatformPath): string {
  return filePath.endsWith(paths.sep) ? filePath : `${filePath}${paths.sep}`;
}

export function isKeyInside<T extends LexicalPathKey | RealPathKey>(
  outer: T,
  inner: T,
  paths: PlatformPath
): boolean {
  return (
    outer !== inner && inner.startsWith(withTrailingSeparator(outer, paths))
  );
}

export function keysOverlap<T extends LexicalPathKey | RealPathKey>(
  first: T,
  second: T,
  paths: PlatformPath
): boolean {
  return (
    first === second ||
    isKeyInside(first, second, paths) ||
    isKeyInside(second, first, paths)
  );
}

async function resolveExistingParent(
  filePath: string,
  paths: PlatformPath
): Promise<string> {
  const parent = paths.dirname(filePath);

  try {
    return normalizeLocation(await realpath(parent), paths);
  } catch {
    return parent;
  }
}

async function readDanglingLinkTarget(
  filePath: string
): Promise<string | undefined> {
  try {
    const entry = await lstat(filePath);

    if (!entry.isSymbolicLink()) {
      return undefined;
    }

    return stripWindowsExtendedPrefix(await readlink(filePath));
  } catch {
    return undefined;
  }
}

async function resolveRealLocation(
  rawPath: string,
  host: HostEnvironment,
  remainingHops = MAX_SYMLINK_HOPS
): Promise<string> {
  const paths = hostPaths(host);
  let current = normalizeLocation(rawPath, paths);
  const canInspectLocalFs =
    (host.platform === "win32") === (process.platform === "win32");

  if (!canInspectLocalFs || remainingHops <= 0) {
    return current;
  }

  const tail: string[] = [];

  for (;;) {
    try {
      const resolved = normalizeLocation(await realpath(current), paths);

      return tail.length > 0
        ? normalizeLocation(paths.join(resolved, ...tail), paths)
        : resolved;
    } catch {
      const linkTarget = await readDanglingLinkTarget(current);

      if (linkTarget !== undefined) {
        const realParent = await resolveExistingParent(current, paths);
        const resolvedTarget = paths.resolve(realParent, linkTarget);
        const combined =
          tail.length > 0
            ? paths.join(resolvedTarget, ...tail)
            : resolvedTarget;

        return resolveRealLocation(combined, host, remainingHops - 1);
      }

      const parent = paths.dirname(current);

      if (parent === current) {
        return tail.length > 0
          ? normalizeLocation(paths.join(current, ...tail), paths)
          : current;
      }

      tail.unshift(paths.basename(current));
      current = parent;
    }
  }
}

function mapRealHomeToHostHome({
  realPath,
  realHomeDir,
  hostHomeDir,
  paths,
  caseInsensitive,
}: {
  realPath: string;
  realHomeDir: string;
  hostHomeDir: string;
  paths: PlatformPath;
  caseInsensitive: boolean;
}): string {
  const realKey = foldCase(realPath, caseInsensitive) as RealPathKey;
  const realHomeKey = foldCase(realHomeDir, caseInsensitive) as RealPathKey;

  if (realKey === realHomeKey) {
    return hostHomeDir;
  }

  if (isKeyInside(realHomeKey, realKey, paths)) {
    const prefixLength = withTrailingSeparator(realHomeDir, paths).length;

    return paths.join(hostHomeDir, realPath.slice(prefixLength));
  }

  return realPath;
}

export async function createFolderLocationResolver(
  host: HostEnvironment
): Promise<FolderLocationResolver> {
  const paths = hostPaths(host);
  const caseInsensitive = isCaseInsensitivePlatform(host.platform);
  const hostHomeDir = normalizeLocation(host.homeDir, paths);
  const realHomeDir = await resolveRealLocation(host.homeDir, host);

  function toLexicalKey(rawPath: string): LexicalPathKey {
    return foldCase(
      normalizeLocation(rawPath, paths),
      caseInsensitive
    ) as LexicalPathKey;
  }

  return {
    paths,
    toLexicalKey,
    async resolve(rawPath: string): Promise<FolderLocation> {
      const realPath = await resolveRealLocation(rawPath, host);

      return {
        displayPath: mapRealHomeToHostHome({
          realPath,
          realHomeDir,
          hostHomeDir,
          paths,
          caseInsensitive,
        }),
        lexicalKey: toLexicalKey(rawPath),
        realKey: foldCase(realPath, caseInsensitive) as RealPathKey,
      };
    },
  };
}
