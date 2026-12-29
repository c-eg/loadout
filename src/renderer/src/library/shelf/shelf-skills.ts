import { computed, ref, watch } from "vue";
import type {
  LibrarySkill,
  Target,
  UnmanagedSkill,
} from "../../../../shared/loadout-bridge";
import { useLibrary } from "../library-store";
import { copyIn, isInUse, isModified, isOn, namesOf } from "../skill-targets";
import type { SkillFilterChoice, SkillFilterOption } from "./SkillFilter.vue";

export function useShelfSkills(shownTarget: () => Target | undefined) {
  const { skills, unmanagedSkills, installs } = useLibrary();
  const query = ref("");
  const filter = ref<SkillFilterChoice>("all");
  watch(
    () => shownTarget()?.id,
    () => {
      filter.value = "all";
    }
  );

  // Uppercasing treats both forms of Greek sigma alike, even mid-query.
  const words = computed(() => query.value.trim().toUpperCase());

  function matches(...fields: Array<string | undefined>) {
    return (
      !words.value ||
      fields.some((field) => field?.toUpperCase().includes(words.value))
    );
  }

  function matching(candidates: LibrarySkill[]) {
    return candidates.filter(({ name, description, source }) =>
      matches(name, description, source.repository)
    );
  }

  // Installing rows stand in for their Skills until the whole batch is done.
  const incomingNames = computed(
    () => new Set(installs.rows.value.map((row) => row.skill.name))
  );
  const shownSkills = computed(() =>
    skills.value.filter(({ name }) => !incomingNames.value.has(name))
  );
  const on = computed(() => {
    const target = shownTarget();

    return shownSkills.value.filter((skill) =>
      target ? isOn(skill, target) : isInUse(skill)
    );
  });
  const off = computed(() =>
    shownSkills.value.filter((skill) => !on.value.includes(skill))
  );
  const modified = computed(() => {
    const target = shownTarget();

    return shownSkills.value.filter((skill) =>
      target ? copyIn(skill, target) === "modified" : isModified(skill)
    );
  });
  const allUnmanaged = computed(() => {
    const target = shownTarget();

    return unmanagedSkills.value.filter(
      (skill) => !target || skill.target.id === target.id
    );
  });
  const filtered = computed(() => {
    // None of those are in the Library.
    if (filter.value === "unmanaged") {
      return [];
    }

    return { all: shownSkills, on, off, modified }[filter.value].value;
  });
  const narrowed = computed(() => filter.value !== "all");
  const listed = computed(() => matching(filtered.value));
  // The last one can leave the list the user is looking at.
  watch([filtered, allUnmanaged], ([managed, unmanaged]) => {
    if (!(filter.value === "unmanaged" ? unmanaged : managed).length) {
      filter.value = "all";
    }
  });

  const incomingHere = computed(() => {
    const target = shownTarget();

    return installs.rows.value.filter(
      ({ skill, job, index }) =>
        matches(skill.name, skill.description, skill.source.repository) &&
        (!target || job.batch.requests[index]?.targetIds.includes(target.id))
    );
  });

  // Several AI tools can have their own Skill of the same name.
  const unmanagedHere = computed(() => {
    const byName = new Map<string, UnmanagedSkill[]>();

    for (const skill of allUnmanaged.value) {
      if (!matches(skill.name, skill.description, skill.target.name)) {
        continue;
      }

      byName.set(skill.name, [...(byName.get(skill.name) ?? []), skill]);
    }

    return [...byName]
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, found]) => ({
        name,
        description: found.find((skill) => skill.description)?.description,
        targetNames: namesOf(found.map((skill) => skill.target)),
      }));
  });

  // A search counts here too, which shows when the filter hides a match. That can
  // be a Skill that is still arriving, or one added outside Loadout.
  const filters = computed((): SkillFilterOption[] => {
    const target = shownTarget();
    const others = words.value
      ? incomingHere.value.length + unmanagedHere.value.length
      : 0;

    return [
      {
        value: "all",
        label: "All",
        count: matching(shownSkills.value).length + others,
      },
      {
        value: "on",
        label: target ? "On" : "In use",
        count: matching(on.value).length,
      },
      {
        value: "off",
        label: target ? "Off" : "Not in use",
        count: matching(off.value).length,
      },
      {
        value: "modified",
        label: "Modified",
        count: matching(modified.value).length,
      },
      {
        value: "unmanaged",
        label: "Added outside Loadout",
        count: unmanagedHere.value.length,
      },
    ];
  });

  return {
    query,
    filter,
    filters,
    narrowed,
    searching: computed(() => !!words.value),
    // What tells one search from another.
    words,
    shownSkills,
    on,
    listed,
    incomingNames,
    incoming: computed(() => (narrowed.value ? [] : incomingHere.value)),
    unmanaged: computed(() =>
      filter.value === "all" || filter.value === "unmanaged"
        ? unmanagedHere.value
        : []
    ),
  };
}

export type ShelfSkills = ReturnType<typeof useShelfSkills>;
