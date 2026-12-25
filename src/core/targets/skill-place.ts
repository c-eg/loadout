import { join } from "node:path";
import type {
  FolderVersion,
  PlacementConflict,
  Target,
  UnmanagedSkillRemovalOutcome,
} from "../api";
import {
  placementIn,
  type ManagedSkill,
  type SkillPlacement,
} from "../library/library-manifest-file";
import {
  isAsPlaced,
  readContents,
  versionOf,
  type FolderContents,
} from "../skills/folder-contents";
import type { SkillFolderPlacementMode } from "../skills/place-skill-folder";
import { removeFolderIf } from "../skills/remove-folder";
import { checkCopyFolder, isSkillFolder } from "../skills/skill-folder";
import { findEntry } from "../storage/find-entry";
import { isToolOwnedFolder } from "./built-in-target-presets";

// The one folder a Skill can have in a Target: what is there now, and whether
// Loadout may put a copy there or take it away. Files the user would lose need
// their answer first. It covers those files as they were when Loadout asked, and
// is checked again on the very folder that is replaced or deleted.

// What Loadout finds where it placed a copy.
export type PlacedCopy =
  | { state: "synced" }
  | { state: "missing" }
  // What the user would lose. Absent if Loadout can't read all of it.
  | { state: "modified"; version?: FolderVersion };

const folderIn = (target: Target, skillName: string) =>
  join(target.skillsFolder, skillName);

// An answer covers what the user gives up and, for a Skill already in the
// Library, the version of it they get instead.
function versionToReview(
  contents: FolderContents,
  replacement?: ManagedSkill
): FolderVersion {
  const version = versionOf(contents);
  return replacement ? `${version}+${replacement.source.treeSha}` : version;
}

// Undefined if Loadout can't read it all, because nobody could tell later
// whether it is still what they saw.
async function reviewedVersion(
  folder: string,
  replacement?: ManagedSkill
): Promise<FolderVersion | undefined> {
  const contents = await readContents(folder).catch(() => undefined);
  return contents && versionToReview(contents, replacement);
}

function changedSinceAgreed({ name }: Target, skillName: string): Error {
  return new Error(
    `${name}'s folder named ${skillName} changed after you chose to replace it. Check that folder and try again.`
  );
}

// Replaces a folder only as the user saw it when they agreed.
function replaceAsReviewed(
  target: Target,
  skillName: string,
  agreed: FolderVersion,
  replacement?: ManagedSkill
): SkillFolderPlacementMode {
  return {
    verifyDisplaced(contents) {
      if (versionToReview(contents, replacement) !== agreed)
        throw changedSinceAgreed(target, skillName);
    },
  };
}

function requirePlacement(skill: ManagedSkill, target: Target): SkillPlacement {
  const placement = placementIn(skill, target.id);
  if (!placement) {
    throw new Error(`${skill.name} isn't active in ${target.name}.`);
  }
  return placement;
}

export async function lookAtCopy(
  skill: ManagedSkill,
  target: Target
): Promise<PlacedCopy> {
  const { state, contents } = await checkCopyFolder(
    folderIn(target, skill.name),
    requirePlacement(skill, target)
  );
  return state === "modified"
    ? { state, version: contents && versionToReview(contents, skill) }
    : { state };
}

function requireReadable(
  version: FolderVersion | undefined,
  skill: ManagedSkill,
  target: Target
): FolderVersion {
  if (version === undefined)
    throw new Error(
      `Loadout can't read everything in ${target.name}'s copy of ${skill.name}, so it won't replace or delete it. Move or delete that folder yourself, then try again.`
    );
  return version;
}

// What to ask before a Modified copy is replaced or deleted.
export async function askAboutEdits(
  skill: ManagedSkill,
  target: Target
): Promise<{ kind: "modified-copy"; version: FolderVersion }> {
  const version = await reviewedVersion(folderIn(target, skill.name), skill);
  return {
    kind: "modified-copy",
    version: requireReadable(version, skill, target),
  };
}

// How to replace a copy Loadout placed. Undefined if it holds edits the user
// hasn't agreed to lose.
export function planReplacing(
  skill: ManagedSkill,
  target: Target,
  copy: Exclude<PlacedCopy, { state: "missing" }>,
  agreed?: FolderVersion
): SkillFolderPlacementMode | undefined {
  if (copy.state === "modified") {
    const version = requireReadable(copy.version, skill, target);
    return version === agreed
      ? replaceAsReviewed(target, skill.name, version, skill)
      : undefined;
  }
  const placement = requirePlacement(skill, target);
  return {
    verifyDisplaced(contents) {
      if (!isAsPlaced(contents, placement))
        throw new Error(
          `${skill.name} changed during the update. Review its copies and try again.`
        );
    },
  };
}

// Deletes a copy that is still as Loadout placed it, or still holds the edits
// the user agreed to lose.
export function removeCopy(
  skill: ManagedSkill,
  target: Target,
  agreed?: FolderVersion
): Promise<"removed" | "kept" | "missing"> {
  const placement = requirePlacement(skill, target);
  return removeFolderIf(
    target.skillsFolder,
    skill.name,
    (contents) =>
      isAsPlaced(contents, placement) ||
      versionToReview(contents, skill) === agreed
  );
}

// Finds what is in the way of a new copy of a Skill. Only an Unmanaged Skill
// can be replaced, and only if the user chooses to. That includes a folder link
// to a Skill, because replacing it leaves the linked files alone. Any other
// link is in the way like an ordinary folder. Asks the filesystem about the
// exact placement path, because case sensitivity can vary by volume even on the
// same computer.
export async function findConflict(
  target: Target,
  skillName: string,
  // Absent while it isn't in the Library yet.
  skill?: ManagedSkill
): Promise<PlacementConflict | undefined> {
  const place = { skillName, target: { id: target.id, name: target.name } };
  const blocked = (explanation: string): PlacementConflict => ({
    kind: "blocked",
    explanation,
    ...place,
  });
  if (isToolOwnedFolder(target.id, skillName))
    return blocked(
      `${target.name} keeps its own ${skillName} folder in its Skills Folder, so Loadout can't place a Skill named ${skillName} there.`
    );
  const folder = folderIn(target, skillName);
  const entry = await findEntry(folder);
  if (!entry) return undefined;
  if (!(await isSkillFolder(folder)))
    return blocked(
      `${target.name} already has a ${entry} named ${skillName} that isn't a Skill, and Loadout won't overwrite it. Move or rename that ${entry}, then try again.`
    );
  const version = await reviewedVersion(folder, skill);
  if (version === undefined)
    return blocked(
      `${target.name} already has a folder named ${skillName}, and Loadout can't read everything in it, so it won't overwrite it. Move or rename that folder, then try again.`
    );
  return { kind: "unmanaged-skill", version, ...place };
}

// A conflict leaves what is in the way alone until the user agrees to replace it
// as it is now.
export async function planNewCopy(
  target: Target,
  skillName: string,
  agreed: FolderVersion | undefined,
  skill?: ManagedSkill
): Promise<
  | { mode: SkillFolderPlacementMode; conflict?: undefined }
  | { mode?: undefined; conflict: PlacementConflict }
> {
  const conflict = await findConflict(target, skillName, skill);
  if (!conflict) return { mode: "create" };
  return conflict.kind === "unmanaged-skill" && conflict.version === agreed
    ? { mode: replaceAsReviewed(target, skillName, agreed, skill) }
    : { conflict };
}

// Nobody is asked while Skills install, so this refuses unless the place is just
// as the user reviewed it, even if what they agreed to replace is gone.
export async function requireNewCopy(
  target: Target,
  skillName: string,
  agreed: FolderVersion | undefined
): Promise<SkillFolderPlacementMode> {
  const { conflict, mode } = await planNewCopy(target, skillName, agreed);
  if (conflict?.kind === "blocked") throw new Error(conflict.explanation);
  if (!mode)
    throw agreed === undefined
      ? new Error(
          `${target.name} already has its own Skill named ${skillName}, and Loadout won't overwrite it unless you choose to.`
        )
      : changedSinceAgreed(target, skillName);
  if (agreed !== undefined && mode === "create")
    throw new Error(
      `${target.name} no longer has a folder named ${skillName}. Review the installation and try again.`
    );
  return mode;
}

export async function removeUnmanagedSkill(
  target: Target,
  name: string,
  agreed: FolderVersion | undefined
): Promise<UnmanagedSkillRemovalOutcome> {
  const folder = folderIn(target, name);
  if (agreed !== undefined) {
    const outcome = await removeFolderIf(
      target.skillsFolder,
      name,
      (contents) => versionToReview(contents) === agreed
    );
    if (outcome !== "kept") return { kind: "removed" };
    // Then there is no Skill left to ask about.
    if (!(await isSkillFolder(folder)))
      throw new Error(
        `Something was saved in ${folder} as Loadout deleted it. That file is still there.`
      );
  }
  const version = await reviewedVersion(folder);
  if (version === undefined)
    throw new Error(
      `Loadout can't read everything in ${folder}, so it won't delete it. Delete that folder yourself instead.`
    );
  return { kind: "unmanaged-skill", version };
}
