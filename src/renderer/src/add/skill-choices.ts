import { computed, shallowRef, type Ref } from "vue";
import type {
  SkillPreview,
  SourcePreview,
} from "../../../shared/loadout-bridge";
import { useLibrary } from "../library/library-store";
import type { InstallJob } from "../library/skill-installs";

export interface NamedSkill {
  name: string;
  // Every folder in the repository that holds a Skill with this name.
  folders: [SkillPreview, ...SkillPreview[]];
}

function groupByName(skills: SkillPreview[]): NamedSkill[] {
  const groups = new Map<string, NamedSkill["folders"]>();

  for (const skill of skills) {
    const folders = groups.get(skill.name);

    if (folders) {
      folders.push(skill);
    } else {
      groups.set(skill.name, [skill]);
    }
  }

  return [...groups]
    .map(([name, folders]) => ({ name, folders }))
    .toSorted((a, b) => (a.name < b.name ? -1 : 1));
}

function onlyFolder({ folders }: NamedSkill) {
  return folders.length === 1 ? folders[0].source.path : undefined;
}

function hasNameConflict({ libraryStatus }: SkillPreview) {
  return libraryStatus.kind === "name-conflict";
}

export function useSkillChoices(
  preview: Readonly<Ref<SourcePreview | undefined>>,
  review?: InstallJob
) {
  const { skills, installs } = useLibrary();
  // Each chosen Skill, with its folder once the user has picked one.
  const chosen = shallowRef<ReadonlyMap<string, string | undefined>>(
    new Map(review?.batch.draft.chosen)
  );
  const named = computed(() => groupByName(preview.value?.skills ?? []));

  // Where the ones the user can't add again are.
  const taken = computed(() => {
    const names = new Map<string, "library" | "adding" | "failed">();

    for (const { name } of skills.value) {
      names.set(name, "library");
    }

    for (const { job, skill } of installs.rows.value) {
      if (job !== review) {
        names.set(
          skill.name,
          job.stage.kind === "failed" ? "failed" : "adding"
        );
      }
    }

    return names;
  });
  const fresh = computed(() =>
    named.value.filter(
      ({ name, folders }) =>
        !taken.value.has(name) &&
        folders.some(
          ({ libraryStatus }) => libraryStatus.kind === "not-in-library"
        )
    )
  );
  // Why some can't be added at all.
  const conflicts = computed(() =>
    named.value.flatMap(({ folders }) =>
      folders.flatMap(({ libraryStatus }) =>
        libraryStatus.kind === "name-conflict"
          ? [libraryStatus.explanation]
          : []
      )
    )
  );
  const others = computed(() => {
    const names = named.value
      .filter(
        (skill) =>
          !fresh.value.includes(skill) && !skill.folders.every(hasNameConflict)
      )
      .map(({ name }) => name);

    function those(where: "library" | "adding" | "failed") {
      return names.filter(
        (name) => (taken.value.get(name) ?? "library") === where
      );
    }

    return [
      { names: those("library"), what: "already in your Library", help: "" },
      { names: those("adding"), what: "being added now", help: "" },
      {
        names: those("failed"),
        what: "couldn’t be added earlier",
        help: "Select Try again beside them in All Skills.",
      },
    ].filter((group) => group.names.length);
  });

  const picked = computed(() =>
    fresh.value.filter(({ name }) => chosen.value.has(name))
  );
  const allPicked = computed(
    () => fresh.value.length > 0 && picked.value.length === fresh.value.length
  );

  return {
    chosen,
    fresh,
    conflicts,
    others,
    picked,
    allPicked,
    needsFolder: computed(() =>
      picked.value
        .map(({ name }) => name)
        .filter((name) => chosen.value.get(name) === undefined)
    ),
    setPicked(skill: NamedSkill, on: boolean) {
      const next = new Map(chosen.value);

      if (on) {
        next.set(skill.name, onlyFolder(skill));
      } else {
        next.delete(skill.name);
      }

      chosen.value = next;
    },
    pickAll() {
      chosen.value = new Map(
        allPicked.value
          ? []
          : fresh.value.map((skill) => [
              skill.name,
              chosen.value.get(skill.name) ?? onlyFolder(skill),
            ])
      );
    },
    chooseFolder(name: string, path: string) {
      chosen.value = new Map(chosen.value).set(name, path);
    },
    clear() {
      chosen.value = new Map();
    },
  };
}

export type SkillChoices = ReturnType<typeof useSkillChoices>;
