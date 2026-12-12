import { realpath, stat } from "node:fs/promises";
import type { CustomTargetProblem, NewCustomTarget, Target } from "../api";
import { hostPaths, type HostEnvironment } from "../host-environment";

export type CustomTargetValidation =
  | { status: "valid"; details: NewCustomTarget }
  | { status: "invalid"; problems: CustomTargetProblem[] };

const caseInsensitiveFileSystemPlatforms: readonly NodeJS.Platform[] = [
  "win32",
  "darwin",
];

async function folderIdentity(
  path: string,
  host: HostEnvironment
): Promise<string> {
  const canonicalPath = await realpath(path).catch(() =>
    hostPaths(host).resolve(path)
  );
  return caseInsensitiveFileSystemPlatforms.includes(host.platform)
    ? canonicalPath.toLowerCase()
    : canonicalPath;
}

async function findFolderOwner(
  skillsDir: string,
  host: HostEnvironment,
  existingTargets: readonly Target[]
): Promise<Target | undefined> {
  const identity = await folderIdentity(skillsDir, host);
  const owners = await Promise.all(
    existingTargets.map(async (target) => ({
      target,
      identity: await folderIdentity(target.skillsDir, host),
    }))
  );
  return owners.find((owner) => owner.identity === identity)?.target;
}

async function describeFolderProblem(
  skillsDir: string,
  host: HostEnvironment,
  existingTargets: readonly Target[]
): Promise<string | undefined> {
  if (skillsDir.trim() === "") {
    return "Choose a folder for this Target.";
  }
  if (!hostPaths(host).isAbsolute(skillsDir)) {
    return "Choose a folder using its full path.";
  }
  const entry = await stat(skillsDir).catch(() => undefined);
  if (!entry) {
    return "This folder doesn't exist.";
  }
  if (!entry.isDirectory()) {
    return "This is a file, not a folder.";
  }
  const owner = await findFolderOwner(skillsDir, host, existingTargets);
  return owner ? `${owner.name} already uses this folder.` : undefined;
}

export async function validateNewCustomTarget(
  details: NewCustomTarget,
  host: HostEnvironment,
  existingTargets: readonly Target[]
): Promise<CustomTargetValidation> {
  const name = details.name.trim();
  const folderProblem = await describeFolderProblem(
    details.skillsDir,
    host,
    existingTargets
  );
  const problems: CustomTargetProblem[] = [
    ...(name === ""
      ? [{ field: "name" as const, message: "Give this Target a name." }]
      : []),
    ...(folderProblem
      ? [{ field: "skillsDir" as const, message: folderProblem }]
      : []),
  ];
  return problems.length > 0
    ? { status: "invalid", problems }
    : {
        status: "valid",
        details: {
          name,
          skillsDir: hostPaths(host).resolve(details.skillsDir),
        },
      };
}
