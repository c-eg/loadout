<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
} from "vue";
import { messageOf } from "../../../shared/error-message";
import type {
  InstallSkillRequest,
  MissingPublicRepository,
  SkillPreview,
  SourcePreview,
  Target,
} from "../../../shared/loadout-bridge";
import { choiceCovers } from "../../../shared/skill-choice";
import { useAnnouncement } from "../announcements";
import { countLabel } from "../count-label";
import { handOffLostFocus } from "../focus-handoff";
import { useGitHubAccount } from "../github/github-account";
import OutlineIcon from "../icons/OutlineIcon.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import { joinNames } from "../join-names";
import type { KeepOrReplaceAnswer } from "../KeepOrReplace.vue";
import { useLibrary } from "../library/library-store";
import type { InstallBatch, InstallJob } from "../library/skill-installs";
import { describeSharing, namesOf } from "../library/skill-places";
import { useLoadoutBridge } from "../loadout-bridge";
import { focusScreenHeading } from "../screen-heading";
import { folderKey, useExistingFolders } from "./existing-folders";
import SkillPick from "./SkillPick.vue";

type Lookup =
  | { kind: "waiting" }
  | { kind: "finding" }
  | MissingPublicRepository
  | { kind: "failed"; message: string }
  | { kind: "found"; preview: SourcePreview };

const { visible, from, repository, review } = defineProps<{
  visible: boolean;
  // Where Back leads.
  from: string;
  // Looked up straight away, such as after first-launch setup.
  repository?: string;
  // A failed install the user wants to change or try again.
  review?: InstallJob;
}>();
const emit = defineEmits<{
  install: [batch: InstallBatch, review?: InstallJob];
  leave: [];
  showSettings: [];
}>();

const bridge = useLoadoutBridge();
const library = useLibrary();
const { skills, enabledTargets, installs } = library;
const account = useGitHubAccount();
const announceLookup = useAnnouncement();
const announceSelection = useAnnouncement();

const draft = review?.batch.draft;
const input = ref(draft?.repository ?? repository ?? "");
// What the results came from, even once the user types something else.
const searched = ref(input.value);
const lookup = shallowRef<Lookup>(
  draft ? { kind: "found", preview: draft.preview } : { kind: "waiting" }
);
const elsewhere = computed(() => input.value.trim() !== searched.value.trim());
// Each chosen Skill, with its folder once the user has picked one.
const chosen = shallowRef<ReadonlyMap<string, string | undefined>>(
  new Map(draft?.chosen)
);
type Tick = { on: boolean; under: string };
const choiceOf = ({ skillChoice }: Target) =>
  JSON.stringify(skillChoice ?? null);
// What the user ticked by hand, and the Skill Choice it was made under. A newer
// choice for the AI tool is the user's latest answer, so it decides again.
const ticks = ref<Partial<Record<Target["id"], Tick>>>({});
if (review)
  for (const target of enabledTargets.value)
    ticks.value[target.id] = {
      on: review.batch.targets.some(({ id }) => id === target.id),
      under: choiceOf(target),
    };
const problem = ref(
  review?.stage.kind === "failed" ? review.stage.message : ""
);
const adding = ref(false);

const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const field = useTemplateRef("field");
const mainAction = useTemplateRef("mainAction");
const foot = useTemplateRef("foot");
const problemNote = useTemplateRef("problemNote");
const fieldId = useId();
const lookupProblemId = useId();
const newSkillsId = useId();
const toolsId = useId();
const summaryId = useId();
defineExpose({
  focusHeading() {
    if (lookup.value.kind === "found") focusScreenHeading(heading.value);
    else field.value?.focus();
  },
});

const preview = computed(() =>
  lookup.value.kind === "found" ? lookup.value.preview : undefined
);
// Where the ones the user can't add again are.
const taken = computed(() => {
  const names = new Map<string, "library" | "adding" | "failed">();
  for (const { name } of skills.value) names.set(name, "library");
  for (const { job, skill } of installs.rows.value)
    if (job !== review)
      names.set(skill.name, job.stage.kind === "failed" ? "failed" : "adding");
  return names;
});
const byName = computed(() => {
  const groups = new Map<string, SkillPreview[]>();
  for (const skill of preview.value?.skills ?? [])
    groups.set(skill.name, [...(groups.get(skill.name) ?? []), skill]);
  return [...groups].toSorted(([a], [b]) => (a < b ? -1 : 1));
});
const fresh = computed(() =>
  byName.value.filter(
    ([name, folders]) =>
      !taken.value.has(name) &&
      folders.some(
        ({ libraryStatus }) => libraryStatus.kind === "not-in-library"
      )
  )
);
const conflicting = computed(() =>
  byName.value.flatMap(([, folders]) =>
    folders.flatMap(({ libraryStatus }) =>
      libraryStatus.kind === "name-conflict" ? [libraryStatus.explanation] : []
    )
  )
);
const others = computed(() => {
  const explained = new Set(
    byName.value
      .filter(([, folders]) =>
        folders.every(
          ({ libraryStatus }) => libraryStatus.kind === "name-conflict"
        )
      )
      .map(([name]) => name)
  );
  const names = byName.value
    .map(([name]) => name)
    .filter(
      (name) =>
        !explained.has(name) && !fresh.value.some(([other]) => other === name)
    );
  const those = (where: "library" | "adding" | "failed") =>
    names.filter((name) => (taken.value.get(name) ?? "library") === where);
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

function setPicked(name: string, folders: SkillPreview[], picked: boolean) {
  problem.value = "";
  const next = new Map(chosen.value);
  if (picked) next.set(name, onlyFolder(folders));
  else next.delete(name);
  chosen.value = next;
}
function onlyFolder(options: SkillPreview[]) {
  return options.length === 1 ? options[0]!.source.path : undefined;
}
// Replacing a folder with this version isn't replacing it with that one.
function useFolder(name: string, path: string) {
  problem.value = "";
  chosen.value = new Map(chosen.value).set(name, path);
  folders.forgetAnswers(name);
}
const picked = computed(() =>
  fresh.value.filter(([name]) => chosen.value.has(name))
);
const allPicked = computed(
  () => fresh.value.length > 0 && picked.value.length === fresh.value.length
);
function pickAll() {
  problem.value = "";
  chosen.value = new Map(
    allPicked.value
      ? []
      : fresh.value.map(([name, options]) => [
          name,
          chosen.value.get(name) ?? onlyFolder(options),
        ])
  );
}

function isTicked(target: Target) {
  const made = ticks.value[target.id];
  return made?.under === choiceOf(target)
    ? made.on
    : covers(target.skillChoice);
}
function covers(skillChoice: Target["skillChoice"]) {
  return !!preview.value && choiceCovers(skillChoice, preview.value.repository);
}
function tick(target: Target, on: boolean) {
  problem.value = "";
  ticks.value = {
    ...ticks.value,
    [target.id]: { on, under: choiceOf(target) },
  };
}
const ticked = computed(() => enabledTargets.value.filter(isTicked));
const unticked = computed(() =>
  enabledTargets.value.filter((target) => !isTicked(target))
);
function tickAll() {
  const on = unticked.value.length > 0;
  for (const target of enabledTargets.value) tick(target, on);
}

function whyTicked(target: Target) {
  if (!covers(target.skillChoice)) return "";
  if (!isTicked(target)) return "Left out this time.";
  return target.skillChoice?.kind === "every"
    ? "Ticked because it gets every new Skill."
    : "Ticked because it gets new Skills from here.";
}
const sharing = computed(() =>
  describeSharing(ticked.value, library.targets.value)
);
function describedBy(target: Target) {
  return (
    [
      whyTicked(target) && `${toolsId}-${target.id}`,
      sharing.value.some(({ lender }) => lender.id === target.id) &&
        `${toolsId}-${target.id}-shared`,
    ]
      .filter(Boolean)
      .join(" ") || undefined
  );
}

const folders = useExistingFolders(
  computed(() => fresh.value.map(([name]) => name)),
  enabledTargets,
  ({ skillName, target }) =>
    chosen.value.has(skillName) &&
    ticked.value.some(({ id }) => id === target.id)
);
// A press that began before another folder turned up isn't about that one.
let pressedOn = "";
function shownFolders() {
  return JSON.stringify(folders.replaceable.value.map(folderKey));
}
function answerAll(answer: KeepOrReplaceAnswer, { detail }: MouseEvent) {
  const byKeyboard = detail === 0;
  if (byKeyboard || pressedOn === shownFolders()) folders.answerAll(answer);
}

// Keep keyboard focus above the pinned footer, however tall its text makes it.
// One that would hide much of the page goes below it instead.
const footPinned = ref(true);
watch(foot, (footer, _, onCleanup) => {
  const main = footer?.closest("main");
  if (!footer || !main || !window.ResizeObserver) return;
  const observer = new ResizeObserver(() => {
    const height = footer.offsetHeight;
    footPinned.value = height * 2 <= main.clientHeight;
    main.style.setProperty(
      "--foot-height",
      footPinned.value ? `${height}px` : "0px"
    );
  });
  observer.observe(footer);
  observer.observe(main);
  onCleanup(() => {
    observer.disconnect();
    main.style.removeProperty("--foot-height");
  });
});

// Files can change while the user is in another app.
watch(library.targets, () => {
  if (preview.value && !adding.value) void folders.lookAgain();
});

// A refresh can take away the folder, Skill or AI tool the user is on.
watch([folders.relevant, folders.look, fresh, enabledTargets], () =>
  handOffLostFocus(root.value, () => {
    if (mainAction.value && !mainAction.value.disabled)
      mainAction.value.focus();
    else focusScreenHeading(heading.value);
  })
);

// Another repository answers what was wrong with the last one, and nobody is
// waiting for that one's Skills any more. Ones already found stay, labelled, so
// a stray key doesn't cost the user their choices.
watch(input, () => {
  if (lookup.value.kind === "found" || !elsewhere.value) return;
  if (lookup.value.kind === "finding") announceLookup();
  lookup.value = { kind: "waiting" };
});

async function find() {
  if (lookup.value.kind === "finding" || !input.value.trim()) return;
  searched.value = input.value;
  problem.value = "";
  chosen.value = new Map();
  ticks.value = {};
  const finding: Lookup = { kind: "finding" };
  lookup.value = finding;
  announceLookup("Looking for Skills…");
  let next: Lookup;
  try {
    const result = await bridge.previewSource(searched.value);
    next = "kind" in result ? result : { kind: "found", preview: result };
  } catch (error) {
    next = {
      kind: "failed",
      message: `Loadout couldn't find Skills there: ${messageOf(error)}`,
    };
  }
  if (lookup.value !== finding) return;
  lookup.value = next;
  if (next.kind === "found") {
    announceLookup(`Found ${countLabel(fresh.value.length, "new Skill")}.`);
    return;
  }
  announceLookup();
  void library.checks.refreshWait();
  await nextTick();
  if (visible && document.activeElement?.closest(".repository-form"))
    field.value?.focus();
}

onMounted(() => {
  if (review) {
    void nextTick(() => focusScreenHeading(heading.value));
  } else {
    field.value?.focus();
    if (repository) void find();
  }
});
function signIn() {
  account.signIn("Your search will run again by itself.");
}
// Signing in answers why the repository couldn't be found.
watch(account.access, async (access, previous) => {
  if (
    access !== "signed-in" ||
    previous === "signed-in" ||
    lookup.value.kind !== "missing-public-repository"
  )
    return;
  void find();
  // The dialog can't return focus to a button that has just gone.
  await nextTick();
  if (visible && document.activeElement === document.body) field.value?.focus();
});

const needsFolder = computed(() =>
  picked.value
    .filter(([name]) => chosen.value.get(name) === undefined)
    .map(([name]) => name)
);
// Long lists would make the footer cover what they're about.
function nameSkills(names: string[]) {
  return names.length > 2
    ? countLabel(names.length, "Skill")
    : joinNames(names);
}
function describeFolders(
  some: { skillName: string; target: { name: string } }[]
) {
  if (some.length > 2) return `${some.length} existing folders`;
  const names = new Set(some.map(({ skillName }) => skillName));
  return names.size === 1
    ? `the existing ${some[0]!.skillName} in ${joinNames(some.map(({ target }) => target.name))}`
    : joinNames(
        some.map(
          ({ skillName, target }) =>
            `the existing ${skillName} in ${target.name}`
        )
      );
}
const blocked = computed(
  () =>
    !picked.value.length ||
    needsFolder.value.length > 0 ||
    folders.undecided.value.length > 0 ||
    folders.look.value.kind === "failed"
);
const summary = computed(() => {
  if (!picked.value.length)
    return enabledTargets.value.length
      ? "Tick the Skills you want and the tools that should get them."
      : "Tick the Skills you want.";
  if (needsFolder.value.length)
    return `First choose which folder to use for ${nameSkills(needsFolder.value)}.`;
  const { undecided, replacing } = folders;
  if (undecided.value.length)
    return `First choose what happens to ${describeFolders(undecided.value)}.`;
  if (replacing.value.length) {
    const what = describeFolders(replacing.value);
    return `${what[0]!.toUpperCase()}${what.slice(1)} will be deleted for good.`;
  }
  const one = picked.value.length === 1;
  const [getting, them] = one ? ["It’ll", "it"] : ["They’ll", "them"];
  const inLibrary = `${one ? "It goes" : "They go"} in your Library only`;
  if (!ticked.value.length)
    return `${inLibrary}. You can turn ${them} on later.`;
  // A folder that stays keeps its Skill out of that AI tool.
  const without = new Map(
    ticked.value.map((target) => [
      target,
      folders.relevant.value
        .filter((folder) => folder.target.id === target.id)
        .map(({ skillName }) => skillName),
    ])
  );
  const on = ticked.value.filter(
    (target) => without.get(target)!.length < picked.value.length
  );
  if (!on.length)
    return `${inLibrary}, because ${namesOf(ticked.value)} ${ticked.value.length === 1 ? "keeps what it has" : "keep what they have"}.`;
  const some = on.filter((target) => without.get(target)!.length);
  const exceptions =
    some.length > 2
      ? ", except where an existing folder stays"
      : some.length
        ? `, except ${joinNames(some.map((target) => nameSkills(without.get(target)!) + (on.length > 1 ? ` in ${target.name}` : "")))}`
        : "";
  const rest = enabledTargets.value.filter((target) => !on.includes(target));
  return (
    `${getting} be on in ${namesOf(on)}${exceptions}.` +
    (rest.length ? ` ${namesOf(rest)} won’t get ${them}.` : "")
  );
});
const action = computed(() => {
  if (!picked.value.length) return "Add Skills";
  const base = `Add ${countLabel(picked.value.length, "Skill")}`;
  const { length } = folders.replacing.value;
  return length ? `${base} and replace ${countLabel(length, "folder")}` : base;
});
watch(
  () => (visible && preview.value ? picked.value.length : undefined),
  (count, previous) => {
    if (previous !== undefined && count !== undefined)
      announceSelection(`${countLabel(count, "Skill")} selected.`);
  }
);

// Everything Add would do, exactly as the page describes it.
const plan = computed(() => {
  if (blocked.value) return undefined;
  const chosenSkills = picked.value.map(([name, options]) =>
    options.find(({ source }) => source.path === chosen.value.get(name))!
  );
  const targets = ticked.value.map(({ id, name }) => ({ id, name }));
  return {
    skills: chosenSkills,
    targets,
    requests: chosenSkills.map(({ name, source }): InstallSkillRequest => {
      const here = folders.relevant.value.filter(
        ({ skillName }) => skillName === name
      );
      const replacing = here.flatMap((folder) =>
        folder.kind === "unmanaged-skill" &&
        folders.answerOf(folder) === "replace"
          ? [[folder.target.id, folder.version] as const]
          : []
      );
      const kept = here
        .map(({ target }) => target.id)
        .filter((id) => !replacing.some(([replaced]) => replaced === id));
      return {
        source,
        targetIds: targets
          .map(({ id }) => id)
          .filter((id) => !kept.includes(id)),
        replacing: Object.fromEntries(replacing),
      };
    }),
  };
});

async function add(event: MouseEvent) {
  const current = preview.value;
  const confirmed = plan.value;
  // The button moves as the page changes. Never take a second click as consent.
  if (!current || !confirmed || adding.value || event.detail > 1) return;
  problem.value = "";
  adding.value = true;
  try {
    const sameFolders = await folders.lookAgain();
    const samePlan =
      preview.value === current &&
      JSON.stringify(plan.value?.requests) ===
        JSON.stringify(confirmed.requests);
    if (!sameFolders || !samePlan) {
      if (folders.look.value.kind !== "failed")
        problem.value = sameFolders
          ? "Your choices changed before Loadout added anything. Check them and try again."
          : "The folders in your AI tools changed. Check your answers and try again.";
      await nextTick();
      problemNote.value?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    emit(
      "install",
      {
        ...confirmed,
        draft: {
          repository: searched.value,
          preview: current,
          chosen: new Map(
            confirmed.skills.map(({ name, source }) => [name, source.path])
          ),
        },
      },
      review
    );
  } finally {
    adding.value = false;
  }
}
</script>

<template>
  <div ref="root" class="add-page">
    <div class="page">
      <header>
        <button
          type="button"
          class="secondary-button small-button back"
          @click="emit('leave')"
        >
          <OutlineIcon name="chevron-right" />{{ from }}
        </button>
        <h1 ref="heading">Add Skills</h1>
      </header>
      <form class="repository-form" @submit.prevent="find">
        <label :for="fieldId" class="small">GitHub repository</label>
        <div class="repository-field">
          <input
            :id="fieldId"
            ref="field"
            v-model="input"
            class="text-input"
            type="text"
            placeholder="owner/repo or a GitHub link"
            autocomplete="off"
            spellcheck="false"
            :aria-invalid="
              lookup.kind === 'failed' ||
              lookup.kind === 'missing-public-repository' ||
              undefined
            "
            :aria-describedby="
              lookup.kind === 'failed' ||
              lookup.kind === 'missing-public-repository'
                ? lookupProblemId
                : undefined
            "
          />
          <button
            type="submit"
            :class="preview ? 'secondary-button' : 'primary-button'"
            :disabled="!input.trim()"
            :aria-disabled="lookup.kind === 'finding' || undefined"
          >
            {{ lookup.kind === "finding" ? "Finding…" : "Find Skills" }}
          </button>
        </div>
      </form>

      <p
        v-if="lookup.kind === 'failed'"
        :id="lookupProblemId"
        role="alert"
        class="error-message"
      >
        {{ lookup.message }}
      </p>
      <div
        v-else-if="lookup.kind === 'missing-public-repository'"
        :id="lookupProblemId"
        role="alert"
        class="card lookup-problem"
      >
        <p>
          Loadout can’t see <b>{{ lookup.repository }}</b>.
          <template
            v-if="
              account.access.value === 'unavailable' || !lookup.signInAvailable
            "
          >
            Check the spelling. Signing in to GitHub isn’t available on this
            computer, so only public repositories work.
          </template>
          <template v-else>
            If it’s private, sign in to GitHub. If not, check the spelling.
          </template>
        </p>
        <button
          v-if="
            account.access.value !== 'unavailable' && lookup.signInAvailable
          "
          type="button"
          class="secondary-button small-button"
          @click="signIn"
        >
          Sign in to GitHub
        </button>
      </div>
      <p v-else-if="lookup.kind === 'finding'" class="muted">
        Looking for Skills…
      </p>

      <p v-if="problem" ref="problemNote" role="alert" class="error-message">
        {{ problem }}
      </p>
      <div v-if="preview" class="add-columns">
        <section class="card" :aria-labelledby="newSkillsId">
          <div class="card-head">
            <input
              v-if="fresh.length > 1"
              type="checkbox"
              aria-label="Select all new Skills"
              :checked="allPicked"
              :indeterminate="picked.length > 0 && !allPicked"
              @change="pickAll"
            />
            <h2 :id="newSkillsId">
              {{
                fresh.length
                  ? countLabel(fresh.length, "new Skill")
                  : preview.skills.length
                    ? "No new Skills"
                    : "No Skills found"
              }}{{ elsewhere ? ` in ${preview.repository}` : "" }}
            </h2>
            <span v-if="fresh.length" class="small muted"
              >{{ picked.length }} selected</span
            >
          </div>
          <div
            v-if="folders.replaceable.value.length > 2"
            class="notice compact all-folders"
          >
            <p>
              {{ folders.replaceable.value.length }} of these folders already
              exist.
            </p>
            <div
              class="notice-actions"
              @pointerdown="pressedOn = shownFolders()"
            >
              <button
                type="button"
                class="secondary-button small-button"
                @click="answerAll('keep', $event)"
              >
                Keep all
              </button>
              <button
                type="button"
                class="secondary-button small-button"
                @click="answerAll('replace', $event)"
              >
                Replace all
              </button>
            </div>
          </div>
          <ul v-if="fresh.length" aria-label="New Skills">
            <SkillPick
              v-for="[name, options] in fresh"
              :key="name"
              :name="name"
              :folders="options"
              :picked="chosen.has(name)"
              :folder="chosen.get(name)"
              :conflicts="
                folders.relevant.value.filter(
                  ({ skillName }) => skillName === name
                )
              "
              :answer-of="folders.answerOf"
              @pick="(on) => setPicked(name, options, on)"
              @use-folder="(path) => useFolder(name, path)"
              @answer="folders.answer"
            />
          </ul>
          <details
            v-for="{ names, what, help } in others"
            :key="what"
            class="card-more small muted"
          >
            <summary>{{ names.length }} {{ what }}</summary>
            <p>{{ names.join(", ") }}</p>
            <p v-if="help">{{ help }}</p>
          </details>
          <details v-if="conflicting.length" class="card-more small muted" open>
            <summary>
              {{ countLabel(conflicting.length, "Skill") }} you can’t add
            </summary>
            <p v-for="explanation in conflicting" :key="explanation">
              {{ explanation }}
            </p>
          </details>
          <details
            v-if="preview.rejectedFolders.length"
            class="card-more small muted"
            :open="!fresh.length"
          >
            <summary>
              {{ countLabel(preview.rejectedFolders.length, "folder") }} Loadout
              can’t use
            </summary>
            <p v-for="folder in preview.rejectedFolders" :key="folder.path">
              <code>{{ folder.path || "Repository root" }}</code>
              {{ folder.problem }}
            </p>
          </details>
        </section>

        <section v-if="fresh.length" class="card" :aria-labelledby="toolsId">
          <div class="card-head">
            <input
              v-if="enabledTargets.length > 2"
              type="checkbox"
              aria-label="Select all AI tools"
              :checked="!unticked.length"
              :indeterminate="ticked.length > 0 && unticked.length > 0"
              @change="tickAll"
            />
            <h2 :id="toolsId">Turn on in</h2>
          </div>
          <div v-if="enabledTargets.length" class="tool-ticks">
            <label v-for="target in enabledTargets" :key="target.id">
              <input
                type="checkbox"
                :checked="isTicked(target)"
                :aria-label="target.name"
                :aria-describedby="describedBy(target)"
                @change="
                  tick(target, ($event.target as HTMLInputElement).checked)
                "
              />
              <TargetIcon :id="target.id" />
              <span>
                {{ target.name }}
                <span
                  v-if="whyTicked(target)"
                  :id="`${toolsId}-${target.id}`"
                  class="small muted"
                  >{{ whyTicked(target) }}</span
                >
              </span>
            </label>
            <p
              v-for="{ lender, text } in sharing"
              :id="`${toolsId}-${lender.id}-shared`"
              :key="lender.id"
              class="small muted"
            >
              {{ text }}
            </p>
          </div>
          <div v-else class="no-tools small muted">
            <p>
              Loadout isn’t managing any AI tools yet, so these go in your
              Library only.
            </p>
            <button
              type="button"
              class="secondary-button small-button"
              @click="emit('showSettings')"
            >
              Choose AI tools
            </button>
          </div>
        </section>
      </div>
    </div>
    <footer
      v-if="preview && fresh.length"
      ref="foot"
      class="add-foot"
      :class="{ pinned: footPinned }"
    >
      <p
        v-if="folders.look.value.kind === 'failed'"
        :id="summaryId"
        role="alert"
        class="error-message"
      >
        {{ folders.look.value.message }}
      </p>
      <p
        v-else
        :id="summaryId"
        class="small"
        :class="
          folders.replacing.value.length && !folders.undecided.value.length
            ? 'danger-text'
            : 'muted'
        "
      >
        {{ summary }}
      </p>
      <button
        v-if="folders.look.value.kind === 'failed'"
        ref="mainAction"
        type="button"
        class="secondary-button"
        @click="folders.lookAgain"
      >
        Try again
      </button>
      <button
        v-else
        ref="mainAction"
        type="button"
        :class="
          folders.replacing.value.length ? 'danger-button' : 'primary-button'
        "
        :aria-describedby="summaryId"
        :disabled="blocked"
        :aria-disabled="
          adding || folders.look.value.kind === 'looking' || undefined
        "
        @click="folders.look.value.kind === 'ready' && add($event)"
      >
        {{ action }}
      </button>
    </footer>
  </div>
</template>
