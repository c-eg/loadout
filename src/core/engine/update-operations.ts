import type {
  CoreEngine,
  SkillUpdateOutcome,
  SkillUpdateRequest,
  Target,
  TargetReference,
  UpdateSettings,
} from "../api";
import type { SkillUpdateDownload } from "../library/download-update";
import {
  placementIn,
  type ManagedSkill,
} from "../library/library-manifest-file";
import type { PlannedCopy } from "../library/place-copies";
import { IncompleteRecoveryError } from "../skills/folder-contents";
import type { SkillFolderPlacementMode } from "../skills/place-skill-folder";
import { UnstorableSkillError } from "../skills/write-skill-files";
import type { SourceAdapter } from "../sources/source-adapter";
import { replaceAsReviewed } from "../targets/placement-check";
import {
  checkPlacedCopy,
  requireEditsVersion,
  updateTargetCopy,
} from "../targets/target-copies";
import { listEnabledTargets } from "../targets/target-snapshot";
import { requireSkill, type EngineContext } from "./engine-context";
import type { Shutdown } from "./shutdown";

type UpdateMode = "manual" | "automatic";

// Undefined if Loadout is closing, or automatic updates were turned off.
type Applied = SkillUpdateOutcome | undefined;

interface UpdatePlan {
  replaced: { target: Target; mode: SkillFolderPlacementMode }[];
  // Edited copies Loadout stops managing.
  kept: TargetReference[];
}

// Undefined if there are edits the user hasn't decided about. Nobody is there
// to ask during an automatic update, so that leaves edited copies alone and
// updates the rest.
async function planUpdate(
  skill: ManagedSkill,
  { edits }: SkillUpdateRequest,
  targets: Target[],
  mode: UpdateMode
): Promise<UpdatePlan | undefined> {
  const plan: UpdatePlan = { replaced: [], kept: [] };
  for (const target of targets) {
    const placement = placementIn(skill, target.id);
    if (!placement) continue;
    const copy = await checkPlacedCopy(skill, target);
    if (copy === "synced")
      plan.replaced.push({
        target,
        mode: updateTargetCopy(skill.name, placement),
      });
    // A deleted copy stays off.
    if (copy !== "modified" || mode === "automatic") continue;
    const agreed = edits?.copies.find(({ targetId }) => targetId === target.id);
    if (!agreed) return undefined;
    if (edits?.answer === "keep") {
      plan.kept.push({ id: target.id, name: target.name });
      continue;
    }
    const version = await requireEditsVersion(skill, target);
    if (version !== agreed.version) return undefined;
    plan.replaced.push({
      target,
      mode: replaceAsReviewed(target, skill.name, version, skill),
    });
  }
  return plan;
}

// The Library's own copy, and every copy that follows it.
function plannedCopies(
  { request, files }: SkillUpdateDownload,
  { replaced }: UpdatePlan,
  libraryFolder: string
): PlannedCopy[] {
  const { skillName } = request;
  return [
    { parentFolder: libraryFolder, skillName, files, mode: "restore" },
    ...replaced.map(({ target, mode }) => ({
      targetId: target.id,
      parentFolder: target.skillsFolder,
      skillName,
      files,
      mode,
    })),
  ];
}

function updatedSkill(
  skill: ManagedSkill,
  { source, description, contentHash }: SkillUpdateDownload,
  { kept }: UpdatePlan
): ManagedSkill {
  return {
    ...skill,
    source,
    description,
    contentHash,
    placements: skill.placements
      .filter(({ targetId }) => !kept.some(({ id }) => id === targetId))
      .map((placement) => ({ ...placement })),
  };
}

// Finding new versions and bringing Skills up to date with them.
export function createUpdateOperations(
  { turns, allowance, libraryUpdates, openExternal }: EngineContext,
  getUpdateSettings: () => Promise<UpdateSettings>,
  shutdown: Shutdown
): Pick<
  CoreEngine,
  | "getUpdateCheckState"
  | "checkForUpdates"
  | "checkForUpdatesIfDue"
  | "updateSkills"
  | "openSkillChanges"
> {
  async function downloadAndPlace(
    requests: SkillUpdateRequest[],
    mode: UpdateMode,
    adapter: SourceAdapter
  ): Promise<Applied> {
    const updates = await libraryUpdates;
    const downloads = await updates.download(requests, mode, adapter);
    return turns.changeLibrary(async (snapshot, library) => {
      if (mode === "automatic" && !(await getUpdateSettings()).autoApplyUpdates)
        return undefined;
      const targets = await listEnabledTargets(snapshot);
      const copies: PlannedCopy[] = [];
      const skills: ManagedSkill[] = [];
      const keptModifiedCopies: TargetReference[] = [];
      for (const download of downloads) {
        const { request } = download;
        const skill = snapshot.manifest.findSkill(request.skillName);
        if (!skill)
          throw new Error(`${request.skillName} is no longer in the Library.`);
        updates.requireUpdate(skill, request.commitSha);
        const plan = await planUpdate(skill, request, targets, mode);
        if (!plan) return { kind: "undecided" };
        copies.push(...plannedCopies(download, plan, turns.libraryFolder));
        skills.push(updatedSkill(skill, download, plan));
        keptModifiedCopies.push(...plan.kept);
      }
      await library.place(copies, skills);
      for (const { name } of skills) updates.forget(name);
      return { kind: "updated", keptModifiedCopies };
    });
  }

  async function applyUpdates(
    ...update: Parameters<typeof downloadAndPlace>
  ): Promise<Applied> {
    if (shutdown.isClosing()) return undefined;
    return shutdown.track(downloadAndPlace(...update));
  }

  async function autoApply(
    ...[requests, ...rest]: Parameters<typeof applyUpdates>
  ): Promise<number> {
    try {
      return (await applyUpdates(requests, ...rest)) ? requests.length : 0;
    } catch (error) {
      // The check only says that it stopped.
      if (error instanceof IncompleteRecoveryError) turns.warn(error.message);
      throw error;
    }
  }

  async function isUndecided(requests: SkillUpdateRequest[]): Promise<boolean> {
    return turns.look(async ({ manifest }, targets) => {
      for (const request of requests) {
        const skill = manifest.findSkill(request.skillName);
        if (skill && !(await planUpdate(skill, request, targets, "manual")))
          return true;
      }
      return false;
    });
  }

  // Trying again wouldn't help, so stop offering this version.
  async function rejectUnstorable(
    error: UnstorableSkillError,
    requests: SkillUpdateRequest[]
  ): Promise<void> {
    const manifest = await turns.readManifest();
    const skill = manifest.findSkill(error.skillName);
    const { commitSha } = requests.find(
      ({ skillName }) => skillName === error.skillName
    )!;
    if (skill) await (await libraryUpdates).reject(skill, commitSha, error);
  }

  return {
    async getUpdateCheckState() {
      return (await libraryUpdates).getCheckState();
    },
    async checkForUpdates() {
      return (await libraryUpdates).check("manual", autoApply);
    },
    async checkForUpdatesIfDue() {
      return (await libraryUpdates).check("scheduled", autoApply);
    },

    async updateSkills(requests) {
      // Better to ask before a download than after it.
      if (await isUndecided(requests)) return { kind: "undecided" };
      try {
        const outcome = await allowance.runSourceOperation(
          "manual",
          (adapter) => applyUpdates(requests, "manual", adapter)
        );
        if (!outcome) throw new Error("Loadout is closing.");
        return outcome;
      } catch (error) {
        if (error instanceof UnstorableSkillError)
          await rejectUnstorable(error, requests);
        throw error;
      }
    },

    async openSkillChanges(skillName, commitSha) {
      const skill = requireSkill(await turns.readManifest(), skillName);
      (await libraryUpdates).requireUpdate(skill, commitSha);
      const compareUrl = allowance.compareUrl?.(skill.source, commitSha);
      if (!compareUrl) throw new Error("This Source has no comparison page.");
      await openExternal(compareUrl);
    },
  };
}
