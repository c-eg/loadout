import { readdir } from "node:fs/promises";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { screen } from "@testing-library/vue";
import type { CoreEngine } from "../../../core/api";
import type {
  CoreSandbox,
  SandboxTargetId,
} from "../../../core/testing/core-sandbox";
import {
  collectionFiles,
  namedSkillFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { openTool } from "./loadout-queries";
import { renderLoadout, type RenderedLoadout } from "./render-loadout";

export const ownFiles = { "SKILL.md": "my own Skill" };
export const undoInCursor = "Undo turning on Skills in Cursor";

// The filter says how many there are of each.
export function findFilter(name: string) {
  return screen.findByRole("radio", { name });
}

export interface ToolPage extends RenderedLoadout {
  user: UserEvent;
  click(name: string | RegExp): Promise<void>;
  choose(name: RegExp): Promise<void>;
}

export function toolPageSteps(sandbox: CoreSandbox) {
  async function installCollection(
    repository: string,
    names: string[],
    targetIds: SandboxTargetId[]
  ) {
    sandbox.github.publish(repository, { files: collectionFiles(names) });
    const engine = sandbox.launchEngine();
    const { skills } = await engine.previewSource(repository);
    await engine.installSkills(
      skills.map(({ source }) => ({ source, targetIds }))
    );
  }

  // Claude Code has everything. Cursor has nothing yet.
  async function installInClaude() {
    await sandbox.enableTargets("claude-code", "cursor");
    await installCollection("acme/tools", ["alpha", "beta"], ["claude-code"]);
    await sandbox.installSkill("studio/slides", slidesFiles, ["claude-code"]);
  }

  // Cursor already has notes, so it opens on its list.
  async function installUnevenly() {
    await installInClaude();
    await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), [
      "claude-code",
      "cursor",
    ]);
  }

  async function openCursor(
    engine: CoreEngine = sandbox.launchEngine()
  ): Promise<ToolPage> {
    const user = userEvent.setup();
    const rendered = renderLoadout(engine);
    await openTool(user, "Cursor");
    return {
      user,
      ...rendered,
      click: async (name: string | RegExp) =>
        user.click(await screen.findByRole("button", { name })),
      choose: (name: RegExp) => user.click(screen.getByRole("radio", { name })),
    };
  }

  async function turnOnEverything(
    button = "Turn on 3 Skills",
    engine?: CoreEngine
  ) {
    const page = await openCursor(engine);
    await page.choose(/^Every Skill/);
    await page.click(button);
    return page;
  }

  function skillsInCursor() {
    return readdir(sandbox.skillsFolderOf("cursor")).then(
      (names) => names.toSorted(),
      () => []
    );
  }

  return {
    installCollection,
    installInClaude,
    installUnevenly,
    openCursor,
    turnOnEverything,
    skillsInCursor,
  };
}
