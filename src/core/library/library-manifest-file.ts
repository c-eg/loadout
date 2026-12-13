import type { BuiltInTargetId, SkillSource } from "../api";
import { createSerialQueue } from "../serial-queue";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

export interface SkillPlacement {
  targetId: BuiltInTargetId;
  contentHash: string;
}

export interface ManagedSkill {
  name: string;
  description: string;
  source: SkillSource;
  contentHash: string;
  placements: SkillPlacement[];
}

export interface LibraryManifest {
  listSkills(): ManagedSkill[];
  findSkill(name: string): ManagedSkill | undefined;
}

export interface LibraryManifestFile {
  read(): Promise<LibraryManifest>;
  addSkill(skill: ManagedSkill): Promise<void>;
}

interface SkillSourceJson {
  repository: string;
  url: string;
  branch: string;
  commitSha: string;
  treeSha: string;
}

interface ManagedSkillJson {
  description: string;
  source: SkillSourceJson;
  contentHash: string;
  targets: Partial<Record<BuiltInTargetId, { contentHash: string }>>;
}

interface LibraryManifestJson {
  skills: Record<string, ManagedSkillJson>;
}

const emptyManifestJson: LibraryManifestJson = { skills: {} };

function copySourceFields(source: SkillSourceJson): SkillSource {
  const { repository, url, branch, commitSha, treeSha } = source;
  return { repository, url, branch, commitSha, treeSha };
}

function toManagedSkillJson(skill: ManagedSkill): ManagedSkillJson {
  return {
    description: skill.description,
    source: copySourceFields(skill.source),
    contentHash: skill.contentHash,
    targets: Object.fromEntries(
      skill.placements.map(({ targetId, contentHash }) => [
        targetId,
        { contentHash },
      ])
    ),
  };
}

function toManagedSkill(name: string, json: ManagedSkillJson): ManagedSkill {
  const placements = Object.entries(json.targets).flatMap(
    ([targetId, placed]) =>
      placed
        ? [
            {
              targetId: targetId as BuiltInTargetId,
              contentHash: placed.contentHash,
            },
          ]
        : []
  );
  return {
    name,
    description: json.description,
    source: copySourceFields(json.source),
    contentHash: json.contentHash,
    placements,
  };
}

function toLibraryManifest(json: LibraryManifestJson): LibraryManifest {
  const skills = Object.entries(json.skills)
    .map(([name, skill]) => toManagedSkill(name, skill))
    .toSorted((a, b) => (a.name < b.name ? -1 : 1));
  return {
    listSkills: () => skills,
    findSkill: (name) => skills.find((skill) => skill.name === name),
  };
}

export function openLibraryManifestFile(filePath: string): LibraryManifestFile {
  const runSerially = createSerialQueue();

  const readManifestJson = () =>
    readJsonFile<LibraryManifestJson>(filePath, emptyManifestJson);

  return {
    async read() {
      return toLibraryManifest(await readManifestJson());
    },
    addSkill(skill) {
      return runSerially(async () => {
        const json = await readManifestJson();
        await writeJsonFileAtomically(filePath, {
          ...json,
          skills: { ...json.skills, [skill.name]: toManagedSkillJson(skill) },
        });
      });
    },
  };
}
