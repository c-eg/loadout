import { computed, shallowReactive, watch } from "vue";
import type {
  InstallProgress,
  InstallSkillRequest,
  LibrarySkill,
  SkillPreview,
  SourcePreview,
  TargetReference,
} from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import { useAnnouncement } from "../announcements";
import { joinNames } from "../join-names";
import { useToasts } from "../toasts";
import { useLoadoutBridge } from "../loadout-bridge";

// Everything Add Skills needs to pick up where the user left off.
export interface AddDraft {
  repository: string;
  preview: SourcePreview;
  // The chosen Skills, each with the folder to take it from.
  chosen: ReadonlyMap<string, string>;
}

export interface InstallBatch {
  skills: SkillPreview[];
  requests: InstallSkillRequest[];
  targets: TargetReference[];
  draft: AddDraft;
}
type Stage =
  | { kind: "refreshing" }
  | InstallProgress
  | { kind: "queued" }
  | { kind: "preparing" }
  // With where to authorize GitHub CLI, if that is what it needs.
  | { kind: "failed"; message: string; notified: boolean; ssoUrl?: string };
export interface InstallJob {
  batch: InstallBatch;
  stage: Stage;
  visible: Set<string>;
}
export interface PendingSkill {
  job: InstallJob;
  skill: SkillPreview;
  index: number;
  offset: number;
}

export function installFailure(skills: SkillPreview[], reason: string) {
  const names = joinNames(skills.map((skill) => skill.name));

  return "Loadout couldn't add " + names + ": " + reason;
}

export function savingLabel({ targets, requests }: InstallBatch) {
  const saving = targets.filter((target) =>
    requests.some((request) => request.targetIds.includes(target.id))
  );

  return (
    "Saving to " +
    joinNames(["Library", ...saving.map(({ name }) => name)]) +
    "…"
  );
}

// The page can also have been used to add something else instead.
function isRetry(batch: InstallBatch, { batch: failed }: InstallJob) {
  return (
    failed.draft.preview === batch.draft.preview ||
    failed.skills.some(({ name }) =>
      batch.skills.some((added) => added.name === name)
    )
  );
}

function preventUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
}

export function useSkillInstalls(
  added: (skills: LibrarySkill[]) => Promise<void>,
  canSeeLibrary: () => boolean
) {
  const bridge = useLoadoutBridge();
  const { notify, dismiss } = useToasts();

  function toastId(job: InstallJob) {
    return `install:${job.batch.skills[0]?.name}`;
  }

  // Keep IPC inputs plain. Only changes of stage need to be reactive.
  const jobs = shallowReactive<InstallJob[]>([]);
  const rows = computed(() =>
    jobs.flatMap((job) => {
      let offset = 0;

      return job.batch.skills.map((skill, index) => {
        const row = { job, skill, index, offset };
        offset += skill.files.length;

        return row;
      });
    })
  );
  const active = computed(() => jobs.find((j) => j.stage.kind !== "failed"));
  watch(
    () => !!active.value,
    (busy, _, onCleanup) => {
      if (!busy) {
        return;
      }

      window.addEventListener("beforeunload", preventUnload);
      onCleanup(() =>
        window.removeEventListener("beforeunload", preventUnload)
      );
    },
    { flush: "sync" }
  );
  useAnnouncement(() => {
    const job = active.value;

    if (!job) {
      return;
    }

    const {
      stage,
      batch: { skills },
    } = job;

    if (stage.kind === "placing") {
      return savingLabel(job.batch);
    }

    if (stage.kind === "downloading") {
      const current = skills[stage.skillIndex];
      const position =
        skills.length > 1
          ? " (" + (stage.skillIndex + 1) + " of " + skills.length + ")"
          : "";

      return current && "Downloading " + current.name + position;
    }
  });

  function acknowledge(job: InstallJob) {
    dismiss(toastId(job));
  }

  function remove(job: InstallJob) {
    const index = jobs.indexOf(job);

    if (index < 0) {
      return;
    }

    acknowledge(job);
    jobs.splice(index, 1);
  }

  function fail(job: InstallJob, reason: string, ssoUrl?: string) {
    const message = installFailure(job.batch.skills, reason);
    const [first] = job.batch.skills;
    const notified = !canSeeLibrary() || !first || !job.visible.has(first.name);
    job.stage = { kind: "failed", message, notified, ssoUrl };

    if (notified) {
      notify({ id: toastId(job), kind: "error", message });
    }
  }

  async function drain() {
    const job = active.value;

    if (!job || job.stage.kind !== "queued") {
      return;
    }

    job.stage = { kind: "preparing" };

    try {
      const installed = await bridge.installSkills(
        job.batch.requests,
        (progress) => {
          job.stage = progress;
        }
      );

      if ("kind" in installed) {
        fail(job, installed.message, installed.ssoUrl);
      } else {
        job.stage = { kind: "refreshing" };
        await added(installed);
        remove(job);
      }
    } catch (error) {
      fail(job, messageOf(error));
    }

    void drain();
  }

  function enqueue(
    batch: InstallBatch,
    // The failed one the user went back to for this.
    review?: InstallJob
  ) {
    if (review && isRetry(batch, review)) {
      remove(review);
    }

    jobs.push(
      shallowReactive<InstallJob>({
        batch,
        stage: { kind: "queued" },
        visible: shallowReactive(new Set<string>()),
      })
    );
    void drain();
  }

  const backgroundProgress = computed(() => {
    const job = active.value;

    if (!job) {
      return;
    }

    if (job.stage.kind !== "downloading") {
      if (canSeeLibrary() && job.visible.size) {
        return;
      }

      if (job.stage.kind === "placing") {
        return { label: savingLabel(job.batch) };
      }

      if (job.stage.kind === "refreshing") {
        return { label: "Updating Library…" };
      }

      return;
    }

    const { skills } = job.batch;
    const current = skills[job.stage.skillIndex];

    if (!current || (canSeeLibrary() && job.visible.has(current.name))) {
      return;
    }

    const total = skills.reduce((sum, skill) => sum + skill.files.length, 0);

    return {
      // The top bar's rail shows how far along the install is.
      label: "Adding " + (skills.length === 1 ? current.name : "Skills"),
      total,
      files: job.stage.downloadedFiles,
    };
  });

  return { rows, enqueue, remove, acknowledge, backgroundProgress };
}
