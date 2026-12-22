import { stat } from "node:fs/promises";
import { choiceAllows } from "../../shared/skill-choice";
import type { BuiltInTargetId, Target, TargetPause } from "../api";
import { hostPaths, type HostEnvironment } from "../host-environment";
import {
  isPlacedIn,
  type LibraryManifest,
} from "../library/library-manifest-file";
import {
  builtInTargetPresets,
  type ResolvedBuiltInTarget,
} from "./built-in-target-presets";
import type { TargetSettings } from "./target-settings-file";

// The saved choices, records and clashes that decide which Targets Loadout may
// write to, read together. Describing a Target also checks that its AI tool is
// still there.
export interface TargetSnapshot {
  resolvedTargets: ResolvedBuiltInTarget[];
  settings: TargetSettings;
  manifest: LibraryManifest;
  clashes: ReadonlyMap<BuiltInTargetId, TargetPause>;
}

export function resolveBuiltInTargets(
  host: HostEnvironment
): ResolvedBuiltInTarget[] {
  return builtInTargetPresets.map((preset) => {
    const paths = preset.resolvePaths(host);
    if (!host.sandboxTargetsDir) return { preset, paths };
    // Detect the AI Tool as usual, but reserve its real folder for overlap checks.
    return {
      preset,
      paths: {
        detectionPaths: paths.detectionPaths,
        realSkillsFolder: paths.skillsFolder,
        skillsFolder: hostPaths(host).join(
          host.sandboxTargetsDir,
          preset.id,
          "skills"
        ),
      },
    };
  });
}

export function resolveTargetById(
  resolvedTargets: readonly ResolvedBuiltInTarget[],
  targetId: string
): ResolvedBuiltInTarget {
  const entry = resolvedTargets.find(
    (candidate) => candidate.preset.id === targetId
  );
  if (!entry) {
    throw new Error(`Unknown AI tool: ${targetId}`);
  }
  return entry;
}

async function targetMarkerExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function isDetected({
  paths,
}: ResolvedBuiltInTarget): Promise<boolean> {
  const results = await Promise.all(
    paths.detectionPaths.map(targetMarkerExists)
  );
  return results.includes(true);
}

export function findDataFolderClash({
  clashes,
}: TargetSnapshot): TargetPause | undefined {
  return [...clashes.values()].find(
    (pause) => pause.kind === "data-folder-clash"
  );
}

export async function describeTarget(
  entry: ResolvedBuiltInTarget,
  { settings, manifest, clashes }: TargetSnapshot
): Promise<Target> {
  const { preset, paths } = entry;
  const detected = await isDetected(entry);
  const skills = manifest.listSkills();
  const managedSkillCount = skills.filter((skill) =>
    isPlacedIn(skill, preset.id)
  ).length;
  const skillChoice = settings.skillChoiceFor(preset.id);
  const base = {
    id: preset.id,
    name: preset.name,
    skillsFolder: paths.skillsFolder,
    detected,
    managedSkillCount,
    outstandingSkillCount: skills.filter(
      (skill) =>
        !isPlacedIn(skill, preset.id) &&
        choiceAllows(skillChoice, skill.source.repository)
    ).length,
    ...(skillChoice && { skillChoice }),
    ...(preset.sharedSkillsNote && !paths.realSkillsFolder
      ? { sharedSkillsNote: preset.sharedSkillsNote }
      : {}),
  };
  const pause = clashes.get(preset.id);
  if (pause) {
    return { ...base, enabled: false, pause };
  }
  return {
    ...base,
    enabled: detected && settings.isTargetEnabled(preset.id),
  };
}

export function describeTargets(snapshot: TargetSnapshot): Promise<Target[]> {
  return Promise.all(
    snapshot.resolvedTargets.map((entry) => describeTarget(entry, snapshot))
  );
}

export async function listEnabledTargets(
  snapshot: TargetSnapshot
): Promise<Target[]> {
  return (await describeTargets(snapshot)).filter((target) => target.enabled);
}

export async function requireEnabledTarget(
  targetId: BuiltInTargetId,
  snapshot: TargetSnapshot
): Promise<Target> {
  const target = await describeTarget(
    resolveTargetById(snapshot.resolvedTargets, targetId),
    snapshot
  );
  if (target.pause) {
    throw new Error(target.pause.explanation);
  }
  if (!target.enabled) {
    throw new Error(`Loadout isn't managing Skills for ${target.name}.`);
  }
  return target;
}
