const windowsDrivePrefix = /^[a-zA-Z]:/;

export function isSafeSkillFilePath(path: string): boolean {
  if (path === "" || path.includes("\\") || path.includes("\0")) {
    return false;
  }

  const segments = path.split("/");

  return (
    !windowsDrivePrefix.test(segments[0] ?? "") &&
    segments.every(
      (segment) => segment !== "" && segment !== "." && segment !== ".."
    )
  );
}

export function unsafeSkillFilePathMessage(path: string): string {
  return `This Skill contains an unsafe file path: ${path}`;
}

export function assertSafeSkillFilePath(path: string): void {
  if (!isSafeSkillFilePath(path)) {
    throw new Error(unsafeSkillFilePathMessage(path));
  }
}

export function findUnsafeSkillFilePath(
  paths: Iterable<string>
): string | undefined {
  for (const path of paths) {
    if (!isSafeSkillFilePath(path)) {
      return path;
    }
  }

  return undefined;
}
