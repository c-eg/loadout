import { z } from "zod";
import type { BuiltInTargetId, SkillSource } from "../api";
import { createSerialQueue } from "../serial-queue";
import type { PlacedFiles } from "../skills/folder-contents";
import { isValidSkillName } from "../skills/skill-inspector";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

export interface SkillPlacement extends PlacedFiles {
  targetId: BuiltInTargetId;
  // The revision it was placed from. An update can change which files can run
  // and nothing else.
  treeSha?: string;
}

/** The PlacedFiles describe the Library's own copy, not the ones in Targets. */
export interface ManagedSkill extends PlacedFiles {
  name: string;
  description: string;
  source: SkillSource;
  // Tells it from an earlier one of the same name that was removed. Skills added
  // by earlier versions have none.
  installation?: string;
  placements: SkillPlacement[];
}

export function placementIn(
  skill: ManagedSkill,
  targetId: BuiltInTargetId
): SkillPlacement | undefined {
  return skill.placements.find((placement) => placement.targetId === targetId);
}

export function isPlacedIn(
  skill: ManagedSkill,
  targetId: BuiltInTargetId
): boolean {
  return placementIn(skill, targetId) !== undefined;
}

export interface LibraryManifest {
  listSkills(): ManagedSkill[];
  findSkill(name: string): ManagedSkill | undefined;
}

// Each change returns the Library as it saved it.
export interface LibraryManifestFile {
  read(): Promise<LibraryManifest>;
  saveSkills(skills: ManagedSkill[]): Promise<LibraryManifest>;
  removePlacement(
    skillName: string,
    targetId: BuiltInTargetId
  ): Promise<LibraryManifest>;
  removeSkill(skillName: string): Promise<LibraryManifest>;
}

// Every object is loose, so changing one Skill keeps what another version
// recorded about the others.
const skillSourceSchema = z.looseObject({
  repository: z.string(),
  url: z.string(),
  // Manifests written before Sources could be scoped to a folder have no path.
  path: z.string().optional(),
  branch: z.string(),
  commitSha: z.string(),
  treeSha: z.string(),
});

const placedFilesShape = {
  contentHash: z.string(),
  // Files placed by earlier versions have no record of who can run them.
  executeBits: z.record(z.string(), z.number()).optional(),
};

const placementsSchema = z.record(
  z.string(),
  z.looseObject({
    ...placedFilesShape,
    treeSha: z.string().optional(),
  })
);

const libraryManifestSchema = z.looseObject({
  skills: z.record(
    // Each name is also a folder's, which Loadout replaces and deletes.
    z.string().refine(isValidSkillName),
    z.looseObject({
      ...placedFilesShape,
      description: z.string(),
      source: skillSourceSchema,
      installation: z.string().optional(),
      targets: placementsSchema,
      sandboxTargets: placementsSchema.optional(),
    })
  ),
});

type PlacementKey = "targets" | "sandboxTargets";
type SkillSourceJson = z.infer<typeof skillSourceSchema>;
type LibraryManifestJson = z.infer<typeof libraryManifestSchema>;
type ManagedSkillJson = LibraryManifestJson["skills"][string];

const emptyManifestJson: LibraryManifestJson = { skills: {} };

function toSkillSourceJson(source: SkillSource): SkillSourceJson {
  const { repository, url, path, branch, commitSha, treeSha } = source;

  return { repository, url, path, branch, commitSha, treeSha };
}

function toSkillSource(json: SkillSourceJson): SkillSource {
  const { repository, url, path = "", branch, commitSha, treeSha } = json;

  return { repository, url, path, branch, commitSha, treeSha };
}

function toManagedSkillJson(
  skill: ManagedSkill,
  key: PlacementKey,
  previous: ManagedSkillJson | undefined
): ManagedSkillJson {
  return {
    targets: {},
    ...previous,
    description: skill.description,
    source: toSkillSourceJson(skill.source),
    installation: skill.installation,
    contentHash: skill.contentHash,
    executeBits: skill.executeBits,
    [key]: Object.fromEntries(
      skill.placements.map(
        ({ targetId, contentHash, treeSha, executeBits }) => [
          targetId,
          { contentHash, treeSha, executeBits },
        ]
      )
    ),
  };
}

function toPlacedFiles({ contentHash, executeBits }: PlacedFiles): PlacedFiles {
  return {
    contentHash,
    ...(executeBits && { executeBits }),
  };
}

function toManagedSkill(
  name: string,
  json: ManagedSkillJson,
  key: PlacementKey
): ManagedSkill {
  const placements = Object.entries(json[key] ?? {}).map(
    ([targetId, placed]) => ({
      targetId: targetId as BuiltInTargetId,
      ...toPlacedFiles(placed),
      ...(placed.treeSha !== undefined && { treeSha: placed.treeSha }),
    })
  );

  return {
    name,
    description: json.description,
    source: toSkillSource(json.source),
    ...(json.installation !== undefined && {
      installation: json.installation,
    }),
    ...toPlacedFiles(json),
    placements,
  };
}

function toLibraryManifest(
  json: LibraryManifestJson,
  key: PlacementKey
): LibraryManifest {
  const skills = Object.entries(json.skills)
    .map(([name, skill]) => toManagedSkill(name, skill, key))
    .toSorted((a, b) => (a.name < b.name ? -1 : 1));

  return {
    listSkills: () => skills,
    findSkill: (name) => skills.find((skill) => skill.name === name),
  };
}

export function openLibraryManifestFile(
  filePath: string,
  scope: "sandbox" | "real"
): LibraryManifestFile {
  // A sandbox placement never grants permission to change a real copy (or vice versa).
  const key = scope === "sandbox" ? "sandboxTargets" : "targets";
  const runSerially = createSerialQueue();

  function readManifestJson() {
    return readJsonFile(filePath, libraryManifestSchema, emptyManifestJson);
  }

  function updateSkills(
    update: (
      skills: LibraryManifestJson["skills"]
    ) => LibraryManifestJson["skills"]
  ) {
    return runSerially(async () => {
      const json = await readManifestJson();
      const updated = { ...json, skills: update(json.skills) };
      // Fails before the save if it's going to. After that, nothing goes back.
      const manifest = toLibraryManifest(updated, key);
      await writeJsonFileAtomically(filePath, updated);

      return manifest;
    });
  }

  return {
    async read() {
      return toLibraryManifest(await readManifestJson(), key);
    },
    saveSkills(saved) {
      return updateSkills((skills) => ({
        ...skills,
        ...Object.fromEntries(
          saved.map((skill) => [
            skill.name,
            toManagedSkillJson(skill, key, skills[skill.name]),
          ])
        ),
      }));
    },
    removePlacement(skillName, targetId) {
      return updateSkills((skills) => {
        const skill = skills[skillName];

        if (!skill) {
          return skills;
        }

        const { [targetId]: _removed, ...targets } = skill[key] ?? {};

        return { ...skills, [skillName]: { ...skill, [key]: targets } };
      });
    },
    removeSkill(skillName) {
      return updateSkills(({ [skillName]: _removed, ...skills }) => skills);
    },
  };
}
