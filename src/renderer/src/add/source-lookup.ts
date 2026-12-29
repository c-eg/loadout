import { computed, ref, shallowRef, watch } from "vue";
import { messageOf } from "../../../shared/error-message";
import type {
  MissingPublicRepository,
  SourcePreview,
  SsoRequired,
} from "../../../shared/loadout-bridge";
import { useGitHubConnection } from "../github/github-connection";
import { useLibrary } from "../library/library-store";
import { useLoadoutBridge } from "../loadout-bridge";

type Lookup =
  | { kind: "waiting" }
  | { kind: "finding" }
  | MissingPublicRepository
  | SsoRequired
  | { kind: "failed"; message: string }
  | { kind: "found"; preview: SourcePreview };

export function useSourceLookup(
  repository: string,
  // Already found, for an install the user came back to.
  found?: SourcePreview
) {
  const bridge = useLoadoutBridge();
  const { login } = useGitHubConnection();
  const { checks } = useLibrary();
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
    if (lookup.value.kind === "found" || !elsewhere.value) {
      return;
    }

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
    if (lookup.value.kind === "finding" || !input.value.trim()) {
      return;
    }

    searched.value = input.value;
    const finding: Lookup = { kind: "finding" };
    lookup.value = finding;
    let next = await look();

    // The user may have connected an account while this looked without one.
    if (
      lookup.value === finding &&
      next.kind === "missing-public-repository" &&
      login.value
    ) {
      next = await look();
    }

    if (lookup.value !== finding) {
      return;
    }

    lookup.value = next;

    if (next.kind !== "found") {
      void checks.refreshWait();
    }
  }

  // An account may be able to see what Loadout couldn't without one.
  watch(login, (connected) => {
    if (connected && lookup.value.kind === "missing-public-repository") {
      void find();
    }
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
