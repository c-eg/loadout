import { computed, onMounted, ref, watch } from "vue";
import { useAnnouncement } from "../announcements";
import { countLabel } from "../count-label";
import { useLibrary } from "../library/library-store";
import type { InstallBatch, InstallJob } from "../library/skill-installs";
import { useExistingFolders } from "./existing-folders";
import { useInstallPlan } from "./install-plan";
import { useSkillChoices } from "./skill-choices";
import { useSourceLookup } from "./source-lookup";
import { useToolChoices } from "./tool-choices";

interface Start {
  // Looked up straight away, such as after first-launch setup.
  repository?: string;
  // A failed install the user wants to change or try again.
  review?: InstallJob;
}

// Everything the user decides while adding Skills, from the repository to what
// happens to any folders that are in the way.
export function useAddSession({ repository, review }: Start) {
  const { targets, enabledTargets } = useLibrary();
  const announce = useAnnouncement();
  const draft = review?.batch.draft;

  const source = useSourceLookup(
    draft?.repository ?? repository ?? "",
    draft?.preview
  );
  const { preview } = source;
  const skills = useSkillChoices(preview, review);
  const tools = useToolChoices(review);
  const folders = useExistingFolders(
    computed(() => skills.fresh.value.map(({ name }) => name)),
    enabledTargets,
    ({ skillName, target }) =>
      skills.chosen.value.has(skillName) &&
      tools.ticked.value.some(({ id }) => id === target.id)
  );
  const plan = useInstallPlan(skills, tools, folders);

  const problem = ref(
    review?.stage.kind === "failed" ? review.stage.message : ""
  );
  const adding = ref(false);

  // What the user chose from the last repository means nothing in another one.
  function startOver() {
    problem.value = "";
    skills.clear();
    tools.clear();
  }

  watch(
    source.lookup,
    ({ kind }) => {
      if (kind === "finding") {
        startOver();
        announce("Looking for Skills…");
      } else if (kind === "found") {
        announce(
          `Found ${countLabel(skills.fresh.value.length, "new Skill")}.`
        );
      } else {
        announce();
      }
    },
    { flush: "sync" }
  );
  // Another choice answers what was wrong with the last ones. It does so at once,
  // so it never clears what Add finds wrong with this one.
  watch(
    [skills.chosen, tools.ticks],
    () => {
      problem.value = "";
    },
    { deep: true, flush: "sync" }
  );
  // Files can change while the user is in another app.
  watch(targets, () => {
    if (preview.value && !adding.value) {
      void folders.lookAgain();
    }
  });
  onMounted(() => {
    if (repository && !review) {
      void source.find();
    }
  });

  return {
    source,
    preview,
    skills,
    tools,
    folders,
    plan,
    problem,
    adding,

    chooseFolder(name: string, path: string) {
      skills.chooseFolder(name, path);
      // Replacing a folder with this version isn't replacing it with that one.
      folders.forgetAnswers(name);
    },

    // What to install, if that is still just what the user agreed to. Otherwise
    // the problem says what changed.
    async confirm(): Promise<InstallBatch | undefined> {
      const current = preview.value;
      const agreed = plan.batch.value;

      if (!current || !agreed || adding.value) {
        return undefined;
      }

      problem.value = "";
      adding.value = true;

      try {
        const sameFolders = await folders.lookAgain();
        const samePlan =
          preview.value === current &&
          JSON.stringify(plan.batch.value?.requests) ===
            JSON.stringify(agreed.requests);

        if (sameFolders && samePlan) {
          return {
            ...agreed,
            draft: {
              repository: source.searched.value,
              preview: current,
              chosen: new Map(
                agreed.skills.map(({ name, source: { path } }) => [name, path])
              ),
            },
          };
        }

        if (folders.look.value.kind !== "failed") {
          problem.value = sameFolders
            ? "Your choices changed before Loadout added anything. Check them and try again."
            : "The folders in your AI tools changed. Check your answers and try again.";
        }

        return undefined;
      } finally {
        adding.value = false;
      }
    },
  };
}

export type AddSession = ReturnType<typeof useAddSession>;
