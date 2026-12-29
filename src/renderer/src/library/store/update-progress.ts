import type { UpdateProgress } from "../../../../shared/loadout-bridge";

export interface SkillProgress {
  label: string;
  // Without a value, the bar only shows that something is happening.
  bar?: { value?: number; max?: number };
}

// How far along one Skill of an update is. They download one after another and
// are then saved together.
export function skillProgress(
  index: number,
  progress: UpdateProgress
): SkillProgress {
  if (progress.kind === "placing") {
    return { label: "Saving…", bar: { value: 1, max: 1 } };
  }

  const { skillIndex, downloadedFiles, totalFiles } = progress;

  if (index < skillIndex) {
    return { label: "Downloaded" };
  }

  if (index > skillIndex) {
    return { label: "Waiting" };
  }

  if (!totalFiles) {
    return { label: "Starting…", bar: {} };
  }

  return {
    label: `${Math.floor((downloadedFiles * 100) / totalFiles)}%`,
    bar: { value: downloadedFiles, max: totalFiles },
  };
}
