import { lstat, readlink, realpath } from "node:fs/promises";
import type { PlatformPath } from "node:path";
import type { BuiltInTargetId, TargetPause, TargetReference } from "../api";
import { hostPaths, type HostEnvironment } from "../host-environment";

export interface TargetFolderEntry {
  id: BuiltInTargetId;
  name: string;
  skillsFolder: string;
}

type OverlapRelation = "same" | "inside" | "contains";

interface Overlap {
  relation: OverlapRelation;
  other: TargetReference;
  sharedFolder: string;
}

interface ResolvedTargetFolder extends TargetFolderEntry {
  realDisplayPath: string;
  comparablePath: string;
}

const MAX_SYMLINK_HOPS = 40;
const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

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
  pathMod: PlatformPath
): string {
  const { root } = pathMod.parse(filePath);
  let end = filePath.length;
  while (
    end > root.length &&
    (filePath[end - 1] === pathMod.sep || filePath[end - 1] === "/")
  ) {
    end -= 1;
  }
  return filePath.slice(0, end);
}

function normalizeLocation(filePath: string, pathMod: PlatformPath): string {
  return stripTrailingSeparators(
    pathMod.normalize(stripWindowsExtendedPrefix(filePath)),
    pathMod
  );
}

function toComparablePath(filePath: string, caseInsensitive: boolean): string {
  return caseInsensitive ? filePath.toLowerCase() : filePath;
}

function withTrailingSeparator(
  filePath: string,
  pathMod: PlatformPath
): string {
  return filePath.endsWith(pathMod.sep)
    ? filePath
    : `${filePath}${pathMod.sep}`;
}

function isPathInside(
  outerPath: string,
  innerPath: string,
  pathMod: PlatformPath
): boolean {
  return (
    outerPath !== innerPath &&
    innerPath.startsWith(withTrailingSeparator(outerPath, pathMod))
  );
}

async function resolveExistingParent(
  filePath: string,
  pathMod: PlatformPath
): Promise<string> {
  const parent = pathMod.dirname(filePath);
  try {
    return normalizeLocation(await realpath(parent), pathMod);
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
  const pathMod = hostPaths(host);
  let current = normalizeLocation(rawPath, pathMod);
  const canInspectLocalFs =
    (host.platform === "win32") === (process.platform === "win32");
  if (!canInspectLocalFs || remainingHops <= 0) {
    return current;
  }

  const tail: string[] = [];
  for (;;) {
    try {
      const resolved = normalizeLocation(await realpath(current), pathMod);
      return tail.length > 0
        ? normalizeLocation(pathMod.join(resolved, ...tail), pathMod)
        : resolved;
    } catch {
      const linkTarget = await readDanglingLinkTarget(current);
      if (linkTarget !== undefined) {
        const realParent = await resolveExistingParent(current, pathMod);
        const resolvedTarget = pathMod.resolve(realParent, linkTarget);
        const combined =
          tail.length > 0
            ? pathMod.join(resolvedTarget, ...tail)
            : resolvedTarget;
        return resolveRealLocation(combined, host, remainingHops - 1);
      }

      const parent = pathMod.dirname(current);
      if (parent === current) {
        return tail.length > 0
          ? normalizeLocation(pathMod.join(current, ...tail), pathMod)
          : current;
      }
      tail.unshift(pathMod.basename(current));
      current = parent;
    }
  }
}

function mapRealHomeToHostHome(
  realPath: string,
  realHomeDir: string,
  hostHomeDir: string,
  pathMod: PlatformPath,
  caseInsensitive: boolean
): string {
  const comparableReal = toComparablePath(realPath, caseInsensitive);
  const comparableRealHome = toComparablePath(realHomeDir, caseInsensitive);
  if (comparableReal === comparableRealHome) {
    return hostHomeDir;
  }
  if (isPathInside(comparableRealHome, comparableReal, pathMod)) {
    const prefixLength = withTrailingSeparator(realHomeDir, pathMod).length;
    return pathMod.join(hostHomeDir, realPath.slice(prefixLength));
  }
  return realPath;
}

function formatOverlapExplanation(
  target: TargetReference,
  overlaps: readonly Overlap[]
): string {
  const same = overlaps.filter((overlap) => overlap.relation === "same");
  const contains = overlaps.filter(
    (overlap) => overlap.relation === "contains"
  );
  const inside = overlaps.filter((overlap) => overlap.relation === "inside");
  const pronoun = overlaps.length === 1 ? "either" : "any of them";

  const clauses: string[] = [];

  if (same.length > 0) {
    const firstSame = same[0]!;
    const names = conjunction.format([
      target.name,
      ...same.map((overlap) => overlap.other.name),
    ]);
    const verb = same.length === 1 ? "both use" : "all use";
    clauses.push(`${names} ${verb} ${firstSame.sharedFolder}`);
  }

  if (contains.length === 1) {
    const inner = contains[0]!;
    clauses.push(
      `${inner.other.name}'s Skills Folder is inside ${target.name}'s (${inner.sharedFolder})`
    );
  } else if (contains.length > 1) {
    const names = conjunction.format(
      contains.map((overlap) => overlap.other.name)
    );
    clauses.push(
      `${names} have Skills Folders inside ${target.name}'s (${contains[0]!.sharedFolder})`
    );
  }

  for (const outer of inside) {
    clauses.push(
      `${target.name}'s Skills Folder is inside ${outer.other.name}'s (${outer.sharedFolder})`
    );
  }

  return `${clauses.join("; ")}, so loadout won't add Skills to ${pronoun} until they point at different folders.`;
}

export async function detectSkillsFolderClashes(
  targets: readonly TargetFolderEntry[],
  host: HostEnvironment
): Promise<ReadonlyMap<BuiltInTargetId, TargetPause>> {
  const pathMod = hostPaths(host);
  const caseInsensitive = isCaseInsensitivePlatform(host.platform);
  const hostHomeDir = normalizeLocation(host.homeDir, pathMod);
  const realHomeDir = await resolveRealLocation(host.homeDir, host);

  const resolvedTargets: ResolvedTargetFolder[] = await Promise.all(
    targets.map(async (target) => {
      const realPath = await resolveRealLocation(target.skillsFolder, host);
      const realDisplayPath = mapRealHomeToHostHome(
        realPath,
        realHomeDir,
        hostHomeDir,
        pathMod,
        caseInsensitive
      );
      return {
        ...target,
        realDisplayPath,
        comparablePath: toComparablePath(realPath, caseInsensitive),
      };
    })
  );

  // Pick one consistent display folder for each group of targets sharing the same comparable location.
  const canonicalDisplayByComparable = new Map<string, string>();
  for (const target of resolvedTargets) {
    if (!canonicalDisplayByComparable.has(target.comparablePath)) {
      canonicalDisplayByComparable.set(
        target.comparablePath,
        target.realDisplayPath
      );
    }
  }
  const sharedDisplayFolderFor = (target: ResolvedTargetFolder) =>
    canonicalDisplayByComparable.get(target.comparablePath) ??
    target.realDisplayPath;

  const clashes = new Map<BuiltInTargetId, TargetPause>();

  for (const target of resolvedTargets) {
    const overlaps: Overlap[] = [];
    for (const candidate of resolvedTargets) {
      if (candidate.id === target.id) {
        continue;
      }
      if (target.comparablePath === candidate.comparablePath) {
        overlaps.push({
          relation: "same",
          other: { id: candidate.id, name: candidate.name },
          sharedFolder: sharedDisplayFolderFor(target),
        });
      } else if (
        isPathInside(target.comparablePath, candidate.comparablePath, pathMod)
      ) {
        overlaps.push({
          relation: "contains",
          other: { id: candidate.id, name: candidate.name },
          sharedFolder: sharedDisplayFolderFor(target),
        });
      } else if (
        isPathInside(candidate.comparablePath, target.comparablePath, pathMod)
      ) {
        overlaps.push({
          relation: "inside",
          other: { id: candidate.id, name: candidate.name },
          sharedFolder: sharedDisplayFolderFor(candidate),
        });
      }
    }

    if (overlaps.length === 0) {
      continue;
    }

    clashes.set(target.id, {
      kind: "skills-folder-clash",
      otherTargets: overlaps.map((overlap) => overlap.other),
      sharedFolder: overlaps[0]!.sharedFolder,
      explanation: formatOverlapExplanation(
        { id: target.id, name: target.name },
        overlaps
      ),
    });
  }

  return clashes;
}
