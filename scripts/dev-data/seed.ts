import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  createCoreEngine,
  configureGitHub,
  type CoreEngine,
} from "../../src/core";
import type { BuiltInTargetId } from "../../src/core/api";
import {
  gitBlobSha,
  type FakeGitHub,
} from "../../src/core/testing/fake-github";
import {
  type DevRepository,
  addableRepositories,
  devTools,
  instructions,
  libraryRepositories,
  seenRevisions,
  unseenRevisions,
} from "./repositories";

// What makes Loadout think each AI tool is installed.
const toolFolders = {
  "claude-code": ".claude",
  codex: ".codex",
  cursor: ".cursor",
  "github-copilot": ".copilot",
  "gemini-cli": ".gemini/tmp",
  opencode: ".config/opencode",
} satisfies Partial<Record<BuiltInTargetId, string>>;
type InstalledTool = keyof typeof toolFolders;

type Publish = (repositories: DevRepository[]) => void;

interface State {
  tools: InstalledTool[];
  offline?: boolean;
  paused?: boolean;
  damaged?: boolean;
  // Fills the Library, which is empty without it.
  use?(engine: CoreEngine, publish: Publish): Promise<void>;
}

async function write(folder: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    const file = join(folder, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

async function writeState(
  {
    folder,
    github,
    publish,
  }: { folder: string; github: FakeGitHub; publish: Publish },
  { tools, paused, damaged, use }: State
) {
  const homeDir = join(folder, "home");
  await mkdir(homeDir, { recursive: true });

  for (const tool of tools) {
    await mkdir(join(homeDir, toolFolders[tool]), { recursive: true });
  }

  if (use) {
    // Long enough ago that Check now is ready at once.
    const seededAt = Date.now() - 3_600_000;
    const engine = createCoreEngine({
      now: () => seededAt,
      dataDir: join(folder, "Loadout Development"),
      host: {
        platform: process.platform,
        homeDir,
        env: {},
        // Seed before making OpenCode share Claude Code’s temporary folder.
        ...(!paused && {
          sandboxTargetsDir: join(folder, "Loadout Development Targets"),
        }),
      },
      openGitHub: configureGitHub(github),
      fileManager: { async openFolder() {} },
      async openExternal() {},
    });
    // Checks wait for the user, so each launch starts the same.
    await engine.setUpdateSettings({
      frequency: "manual",
      autoApplyUpdates: false,
    });
    await use(engine, publish);
  }

  if (damaged) {
    const manifest = join(folder, "Loadout Development", "library.json");
    await copyFile(manifest, manifest + ".backup");
    await writeFile(manifest, "{");
  }
}

async function fillLibrary(engine: CoreEngine, repositories: DevRepository[]) {
  for (const { repository } of repositories) {
    const { skills } = await engine.previewSource(repository);
    await engine.installSkills(
      skills.map(({ source }) => ({ source, targetIds: [] }))
    );
  }
}

async function turnOn(
  engine: CoreEngine,
  targetId: InstalledTool,
  skillNames: string[]
) {
  await engine.setTargetEnabled(targetId, true);
  const { turnedOn } = await engine.turnOnSkills({ targetId, skillNames });

  if (turnedOn.length !== skillNames.length) {
    throw new Error(`${targetId} didn't get all of ${skillNames.join(", ")}.`);
  }
}

async function skillsFoldersOf(engine: CoreEngine) {
  const targets = await engine.listTargets();

  return (targetId: InstalledTool, skillName = "") => {
    const target = targets.find(({ id }) => id === targetId);

    if (!target) {
      throw new Error(targetId);
    }

    return join(target.skillsFolder, skillName);
  };
}

// A Library in use, with something to decide on every page.
async function useEverything(engine: CoreEngine, publish: Publish) {
  await fillLibrary(engine, libraryRepositories);
  await turnOn(engine, "claude-code", [
    "api-contracts",
    "architecture-map",
    "bug-reproduction",
    "changelog",
    "chart-picker",
    "code-review",
    "copy-edit",
    "handover",
    "headline-lab",
    "incident-report",
    "onboarding",
    "query-review",
  ]);
  await turnOn(engine, "codex", [
    "code-review",
    "csv-cleanup",
    "migration-plan",
    "onboarding",
    "style-guide",
  ]);
  // Loadout no longer looks at the copies in an AI tool it stopped managing.
  await turnOn(engine, "github-copilot", ["newsletter", "changelog"]);
  await engine.setTargetEnabled("github-copilot", false);
  await engine.setTargetEnabled("cursor", true);

  publish(seenRevisions);
  await engine.checkForUpdates();
  publish(unseenRevisions);

  const folderOf = await skillsFoldersOf(engine);
  const edits = { "references/our-notes.md": "# How our team does it\n" };
  await write(folderOf("claude-code", "code-review"), edits);
  await write(folderOf("claude-code", "onboarding"), edits);
  await write(folderOf("codex", "style-guide"), edits);
  await rm(folderOf("claude-code", "handover"), {
    recursive: true,
    maxRetries: 10,
  });

  const added: Array<[InstalledTool, string[]]> = [
    // Also in acme/examples, so adding those asks what to keep.
    ["claude-code", ["invoice-checker", "pdf-tools", "slides", "team-voice"]],
    ["codex", ["pdf-tools", "team-voice"]],
    // Also in the Library, so turning those on asks what to keep.
    ["cursor", ["fact-check", "meeting-notes", "test-plan"]],
  ];

  for (const [targetId, names] of added) {
    for (const name of names) {
      await write(folderOf(targetId, name), {
        "SKILL.md": instructions(name, "Written by hand for our team."),
      });
    }
  }

  await write(folderOf("claude-code", "scratch-notes"), {
    "SKILL.md": "Notes without a name or description.\n",
  });
  // Not a Skill, so Loadout can't offer to replace it.
  await write(folderOf("codex", "travel-planner"), { "todo.txt": "Pack.\n" });
}

async function useDevTools(engine: CoreEngine) {
  const repositories = libraryRepositories.filter(
    ({ repository }) => repository === devTools
  );

  await fillLibrary(engine, repositories);
  await turnOn(engine, "claude-code", ["changelog", "code-review"]);
  await turnOn(engine, "codex", ["code-review", "test-plan"]);
  await engine.checkForUpdates();
}

const available = [...libraryRepositories, ...addableRepositories];

// Each is a launch, such as `pnpm dev first-launch`.
const states: Record<string, State> = {
  everything: {
    tools: ["claude-code", "codex", "cursor", "github-copilot", "opencode"],
    use: useEverything,
  },
  "first-launch": {
    tools: Object.keys(toolFolders) as InstalledTool[],
  },
  "no-tools": { tools: [] },
  "paused-tools": {
    tools: ["claude-code", "codex"],
    // OpenCode will point to Claude Code’s folder on launch.
    paused: true,
    use: useDevTools,
  },
  damaged: {
    tools: ["claude-code", "codex"],
    use: useDevTools,
    damaged: true,
  },
  offline: {
    tools: ["claude-code", "codex"],
    offline: true,
    use: useDevTools,
  },
};

/** Install through the real engine before enabling simulated failures. */
export async function seedState({
  folder,
  github,
  name = "everything",
}: {
  folder: string;
  github: FakeGitHub;
  name?: string;
}) {
  const state = Object.hasOwn(states, name) ? states[name] : undefined;

  if (!state) {
    throw new Error(
      `There is no ${name}. Choose from ${Object.keys(states).join(", ")}.`
    );
  }

  const troubles: Record<string, string> = {};
  const flakyBlobs: string[] = [];

  function publish(repositories: DevRepository[]) {
    for (const { repository, trouble, ...content } of repositories) {
      github.publish(repository, content);

      if (trouble) {
        troubles[repository] = trouble;
      }

      // With GitHub CLI, downloads use blob IDs instead of file paths.
      if (trouble === "flaky") {
        for (const [path, file] of Object.entries(content.files)) {
          if (!path.endsWith("SKILL.md")) {
            flakyBlobs.push(
              gitBlobSha(
                Buffer.from(typeof file === "string" ? file : file.content)
              )
            );
          }
        }
      }
    }
  }

  publish(available);
  await writeState({ folder, github, publish }, state);

  return {
    paused: state.paused,
    network: { offline: state.offline, troubles, flakyBlobs },
  };
}
