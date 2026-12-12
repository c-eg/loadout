import { stat } from "node:fs/promises";
import type { CustomTargetProblem, NewCustomTarget, Target } from "../api";
import { hostPaths, type HostEnvironment } from "../host-environment";

export type CustomTargetValidation =
  | { status: "valid"; details: NewCustomTarget }
  | { status: "invalid"; problems: CustomTargetProblem[] };

function nameProblems(name: string): CustomTargetProblem[] {
  return name === ""
    ? [{ field: "name", message: "Give this Target a name." }]
    : [];
}

const caseInsensitiveFileSystemPlatforms: readonly NodeJS.Platform[] = [
  "win32",
  "darwin",
];

function folderIdentity(path: string, host: HostEnvironment): string {
  const resolved = hostPaths(host).resolve(path);
  return caseInsensitiveFileSystemPlatforms.includes(host.platform)
    ? resolved.toLowerCase()
    : resolved;
}

function findFolderOwner(
  skillsDir: string,
  host: HostEnvironment,
  existingTargets: readonly Target[]
): Target | undefined {
  const identity = folderIdentity(skillsDir, host);
  return existingTargets.find(
    (target) => folderIdentity(target.skillsDir, host) === identity
  );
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
  const owner = findFolderOwner(skillsDir, host, existingTargets);
  if (owner) {
    return `${owner.name} already uses this folder.`;
  }
  return undefined;
}

async function folderProblems(
  skillsDir: string,
  host: HostEnvironment,
  existingTargets: readonly Target[]
): Promise<CustomTargetProblem[]> {
  const message = await describeFolderProblem(skillsDir, host, existingTargets);
  return message ? [{ field: "skillsDir", message }] : [];
}

export async function validateNewCustomTarget(
  details: NewCustomTarget,
  host: HostEnvironment,
  existingTargets: readonly Target[]
): Promise<CustomTargetValidation> {
  const name = details.name.trim();
  const problems = [
    ...nameProblems(name),
    ...(await folderProblems(details.skillsDir, host, existingTargets)),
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
