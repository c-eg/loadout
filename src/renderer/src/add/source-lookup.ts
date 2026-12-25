import { computed, ref, shallowRef, watch } from "vue";
import { messageOf } from "../../../shared/error-message";
import type {
  MissingPublicRepository,
  SourcePreview,
} from "../../../shared/loadout-bridge";
import { useAnnouncement } from "../announcements";
import { countLabel } from "../count-label";
import { useGitHubAccount } from "../github/github-account";
import { useLibrary } from "../library/library-store";
import { useLoadoutBridge } from "../loadout-bridge";

type Lookup =
  | { kind: "waiting" }
  | { kind: "finding" }
  | MissingPublicRepository
  | { kind: "failed"; message: string }
  | { kind: "found"; preview: SourcePreview };

interface Search {
  repository: string;
  // Already found, for an install the user came back to.
  found?: SourcePreview;
  // What the user chose from the last repository means nothing in another one.
  startOver(): void;
  countNew(): number;
}

// Finds the Skills in the repository the user types.
export function useSourceLookup({
  repository,
  found,
  startOver,
  countNew,
}: Search) {
  const bridge = useLoadoutBridge();
  const account = useGitHubAccount();
  const { checks } = useLibrary();
  const announce = useAnnouncement();
  const input = ref(repository);
  // What the results came from, even once the user types something else.
  const searched = ref(repository);
  const lookup = shallowRef<Lookup>(
    found ? { kind: "found", preview: found } : { kind: "waiting" }
  );
  const elsewhere = computed(
    () => input.value.trim() !== searched.value.trim()
  );

  // Another repository answers what was wrong with the last one, and nobody is
  // waiting for that one's Skills any more. Ones already found stay, labelled,
  // so a stray key doesn't cost the user their choices.
  watch(input, () => {
    if (lookup.value.kind === "found" || !elsewhere.value) return;
    if (lookup.value.kind === "finding") announce();
    lookup.value = { kind: "waiting" };
  });

  async function look(): Promise<Lookup> {
    try {
      const result = await bridge.previewSource(searched.value);
      return "kind" in result ? result : { kind: "found", preview: result };
    } catch (error) {
      return {
        kind: "failed",
        message: `Loadout couldn't find Skills there: ${messageOf(error)}`,
      };
    }
  }

  async function find() {
    if (lookup.value.kind === "finding" || !input.value.trim()) return;
    searched.value = input.value;
    startOver();
    const finding: Lookup = { kind: "finding" };
    lookup.value = finding;
    announce("Looking for Skills…");
    const next = await look();
    if (lookup.value !== finding) return;
    lookup.value = next;
    if (next.kind === "found") {
      announce(`Found ${countLabel(countNew(), "new Skill")}.`);
      return;
    }
    announce();
    void checks.refreshWait();
  }

  // Signing in answers why the repository couldn't be found.
  watch(account.access, (access, previous) => {
    if (
      access === "signed-in" &&
      previous !== "signed-in" &&
      lookup.value.kind === "missing-public-repository"
    )
      void find();
  });

  return {
    input,
    searched,
    lookup,
    preview: computed(() =>
      lookup.value.kind === "found" ? lookup.value.preview : undefined
    ),
    elsewhere,
    find,
  };
}

export type SourceLookup = ReturnType<typeof useSourceLookup>;
