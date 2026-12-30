import { shallowRef } from "vue";
import type { TargetId, useLibraryPage } from "./library-page";
import { useLibrary } from "./library-store";
import type { InstallBatch, InstallJob } from "./skill-installs";

interface AddingSkillsOptions {
  libraryPage: Pick<
    ReturnType<typeof useLibraryPage>,
    "page" | "targetId" | "go"
  >;
  focusAddPage(): void;
  focusList(): void;
}

export function useAddingSkills({
  libraryPage: { page, targetId: shownTargetId, go },
  focusAddPage,
  focusList,
}: AddingSkillsOptions) {
  const { installs } = useLibrary();

  // What Add Skills starts from. It stays open, even if the user goes elsewhere,
  // until they add something or go back.
  const adding = shallowRef<{ repository?: string; review?: InstallJob }>();
  const addPageKey = shallowRef(0);

  async function add(repository?: string, review?: InstallJob) {
    const resuming = adding.value && !repository && !review;

    if (!resuming) {
      adding.value = { repository, review };
      addPageKey.value++;
    }

    await go({ kind: "adding", targetId: shownTargetId.value });

    if (resuming) {
      focusAddPage();
    }
  }

  async function leaveAdding(targetId?: TargetId) {
    adding.value = undefined;
    await go({ kind: "list", targetId });
    focusList();
  }

  /**
   * Leaves Add Skills for the list of all Skills, which has every Skill just
   * added, wherever it is on.
   */
  async function install(batch: InstallBatch, review?: InstallJob) {
    installs.enqueue(batch, review);

    // The last look at the folders can finish after the user has gone elsewhere.
    if (page.value.kind === "adding") {
      await leaveAdding();
    } else {
      adding.value = undefined;
    }
  }

  function reviewInstall(job: InstallJob) {
    installs.acknowledge(job);
    void add(undefined, job);
  }

  return { adding, addPageKey, add, leaveAdding, install, reviewInstall };
}
