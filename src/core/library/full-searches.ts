import { repositoryKey } from "../../shared/source-location";
import type { FullSearch } from "../api";
import type { SourceDiscovery } from "../sources/source-adapter";
import type { FullSearchesFile } from "./full-searches-file";
import type { LibraryManifest, ManagedSkill } from "./library-manifest-file";
import type { LibraryTurns } from "./library-turns";

function repositoriesIn(manifest: LibraryManifest) {
  return new Set(
    manifest.listSkills().map(({ source }) => repositoryKey(source.repository))
  );
}

/**
 * Remembers which Skills the last full search of each repository found. Those
 * of a repository outside the Library are only held in memory. Nothing here
 * fails what the user asked for.
 */
export function createFullSearches({
  file,
  turns,
}: {
  file: FullSearchesFile;
  turns: LibraryTurns;
}) {
  const found = new Map<string, FullSearch>();
  // Which search of each repository its names came from.
  const recorded = new Map<string, number>();
  let started = 0;

  async function load() {
    const [saved, manifest] = await Promise.all([
      file.read(),
      turns.readManifest(),
    ]);
    const repositories = repositoriesIn(manifest);

    for (const search of saved) {
      const key = repositoryKey(search.repository);

      // The save after a removal can have failed.
      if (repositories.has(key)) {
        found.set(key, search);
      }
    }
  }

  const loaded = load().catch(() => {});

  /** What is known about the repositories in the Library. */
  async function inLibrary(manifest: LibraryManifest): Promise<FullSearch[]> {
    await loaded;
    const repositories = repositoriesIn(manifest);

    return [...found]
      .filter(([key]) => repositories.has(key))
      .map(([, search]) => search);
  }

  /** Call during a turn, with the Library as last saved. */
  async function save(manifest: LibraryManifest) {
    await file.save(await inLibrary(manifest)).catch(() => {});
  }

  return {
    inLibrary,
    save,
    /** Takes the Library as it is without the Skill. */
    async afterRemoving({ source }: ManagedSkill, manifest: LibraryManifest) {
      await loaded;
      const key = repositoryKey(source.repository);

      if (!repositoriesIn(manifest).has(key)) {
        found.delete(key);
      }

      await save(manifest);
    },
    /** Starts a search. Record what it finds unless it fails. */
    start() {
      const search = ++started;

      return async function record({
        wholeRepository,
        repository,
        skills,
      }: SourceDiscovery) {
        await loaded;
        const key = repositoryKey(repository);

        if (!wholeRepository || search < (recorded.get(key) ?? 0)) {
          return;
        }

        recorded.set(key, search);
        found.set(key, {
          repository,
          skillNames: [...new Set(skills.map(({ name }) => name))],
        });
        await turns
          .saveIfWritable(async () => save(await turns.readManifest()))
          .catch(() => {});
      };
    },
  };
}

export type FullSearches = ReturnType<typeof createFullSearches>;
