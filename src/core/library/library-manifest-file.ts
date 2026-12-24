import type { BuiltInTargetId, SkillSource } from "../api";
import { createSerialQueue } from "../serial-queue";
import type { PlacedFiles } from "../skills/skill-folder";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

export interface SkillPlacement extends PlacedFiles {
  targetId: BuiltInTargetId;
  // The revision it was placed from. An update can change which files can run
  // and nothing else.
  treeSha?: string;
}

export interface ManagedSkill {
  name: string;
  description: string;
  source: SkillSource;
  contentHash: string;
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

export interface LibraryManifestFile {
  read(): Promise<LibraryManifest>;
  saveSkills(skills: ManagedSkill[]): Promise<void>;
  removePlacement(skillName: string, targetId: BuiltInTargetId): Promise<void>;
  removeSkill(skillName: string): Promise<void>;
}

interface SkillSourceJson {
  repository: string;
  url: string;
  // Manifests written before Sources could be scoped to a folder have no path.
  path?: string;
  branch: string;
  commitSha: string;
  treeSha: string;
}

type PlacementKey = "targets" | "sandboxTargets";
type PlacementJson = Omit<SkillPlacement, "targetId">;
type PlacementsJson = Partial<Record<BuiltInTargetId, PlacementJson>>;

interface ManagedSkillJson {
  description: string;
  source: SkillSourceJson;
  contentHash: string;
  targets: PlacementsJson;
  sandboxTargets?: PlacementsJson;
}

interface LibraryManifestJson {
  skills: Record<string, ManagedSkillJson>;
}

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
    contentHash: skill.contentHash,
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

function toManagedSkill(
  name: string,
  json: ManagedSkillJson,
  key: PlacementKey
): ManagedSkill {
  const placements = Object.entries(json[key] ?? {}).flatMap(
    ([targetId, placed]) =>
      placed
        ? [
            {
              targetId: targetId as BuiltInTargetId,
              contentHash: placed.contentHash,
              // Placements recorded by earlier versions have neither.
              ...(typeof placed.treeSha === "string" && {
                treeSha: placed.treeSha,
              }),
              ...(typeof placed.executeBits === "object" && {
                executeBits: placed.executeBits,
              }),
            },
          ]
        : []
  );
  return {
    name,
    description: json.description,
    source: toSkillSource(json.source),
    contentHash: json.contentHash,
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

  const readManifestJson = () =>
    readJsonFile<LibraryManifestJson>(filePath, emptyManifestJson);

  const updateSkills = (
    update: (
      skills: LibraryManifestJson["skills"]
    ) => LibraryManifestJson["skills"]
  ) =>
    runSerially(async () => {
      const json = await readManifestJson();
      await writeJsonFileAtomically(filePath, {
        ...json,
        skills: update(json.skills),
      });
    });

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
