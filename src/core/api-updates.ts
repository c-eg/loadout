// The part of the API about updates to Skills. Import it from api.ts.

import type {
  BuiltInTargetId,
  FolderVersion,
  SkillSource,
  TargetReference,
} from "./api";

/**
 * Counts one Skill's files at a time. How many a Skill has is only known once
 * the first arrives.
 */
export type UpdateProgress =
  | {
      kind: "downloading";
      skillIndex: number;
      downloadedFiles: number;
      totalFiles?: number;
    }
  | { kind: "placing" };

interface UpdateCheckOutcomes {
  /** Successfully checked Managed Skills, excluding unavailable Sources. */
  checked: number;
  applied: number;
  available: number;
  unavailable: number;
  /**
   * Revisions at the start of a completed check, including unsuccessful
   * attempts. For an interrupted check, the list reflects the Library as it is
   * now.
   */
  skills: Array<{
    name: string;
    source: SkillSource;
    availableCommitSha?: string;
    unavailableReason?: string;
  }>;
}

export interface CompletedUpdateCheck extends UpdateCheckOutcomes {
  kind: "completed";
}

/**
 * No check ran for whoever asked, or Loadout started closing before one could
 * finish. "joined" means a manual check answers for a scheduled one. The state
 * is absent if Loadout can't tell.
 */
export interface SkippedUpdateCheck {
  kind: "skipped";
  reason: "waiting" | "not-due" | "no-skills" | "joined" | "closing";
  state?: UpdateCheckState;
}

export type UpdateCheckResult = CompletedUpdateCheck | SkippedUpdateCheck;

/**
 * A check that failed. The state can say how far it got and when to try again,
 * and is absent if Loadout can't tell.
 */
export interface UpdateCheckFailure {
  kind: "error";
  message: string;
  state?: UpdateCheckState;
}

export class UpdateCheckError extends Error {
  constructor(
    message: string,
    readonly state: UpdateCheckState | undefined,
    cause: unknown
  ) {
    super(message, { cause });
  }
}

export interface CheckReport {
  /**
   * Who asked for the check. "both" if someone joined a scheduled check by
   * hand.
   */
  trigger: "scheduled" | "manual" | "both";
  result: CompletedUpdateCheck | UpdateCheckFailure;
  /**
   * Whether to announce available updates outside Loadout's window. They then
   * count as announced, so later scheduled checks don't repeat them.
   */
  shown: boolean;
}

export interface UpdateCheckInterruption extends UpdateCheckOutcomes {
  /**
   * "connection" means Loadout couldn't use the GitHub CLI connection any more.
   */
  reason:
    "network" | "github" | "reserve" | "oversized" | "connection" | "failed";
  retryAt: number;
  total: number;
  manual: boolean;
}

export type UpdateCheckState = {
  /** When the last check finished, even if some Sources were unavailable. */
  lastCheckedAt?: number;
} & UpdateCheckProgress;

export type UpdateCheckProgress =
  | { kind: "idle" | "running"; interruption?: UpdateCheckInterruption }
  | {
      kind: "waiting";
      reason: "github" | "reserve";
      retryAt: number;
      anonymous: boolean;
      interruption?: UpdateCheckInterruption;
    }
  | {
      kind: "waiting";
      reason: "cooldown";
      retryAt: number;
      interruption?: UpdateCheckInterruption;
    }
  | {
      kind: "waiting";
      reason: "network";
      retryAt: number;
      interruption: UpdateCheckInterruption;
    };

export interface UpdateSettings {
  frequency: "manual" | "6h" | "daily";
  autoApplyUpdates: boolean;
}

export interface AvailableUpdate {
  kind: "available";
  commitSha: string;
  compareUrl?: string;
}

export interface UnavailableUpdate {
  kind: "unavailable";
  reason: string;
  /**
   * Where the user can give GitHub CLI access, if that is what the Source
   * needs.
   */
  ssoUrl?: string;
}

export interface SkillUpdateRequest {
  skillName: string;
  commitSha: string;
  /**
   * What the user decided about the Skill's Modified copies. Keeping one stops
   * managing it. Replacing one covers only the version they saw.
   */
  modifiedCopies?: {
    answer: "keep" | "replace";
    copies: Array<{ targetId: BuiltInTargetId; version?: FolderVersion }>;
  };
}

/**
 * The Skills are updated together, with their copies, or not at all.
 * "undecided" means the user still needs to choose what to do with some
 * Modified copies, so no Skills were updated.
 */
export type SkillUpdateOutcome =
  | { kind: "undecided" }
  | {
      kind: "updated";
      /**
       * AI tools where the user kept the Modified copy and Loadout stopped
       * managing it.
       */
      keptModifiedCopies: TargetReference[];
    };
