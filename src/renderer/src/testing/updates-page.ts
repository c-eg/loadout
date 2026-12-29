import userEvent, { type UserEvent } from "@testing-library/user-event";
import { fireEvent, screen, waitFor } from "@testing-library/vue";
import { expect, vi } from "vitest";
import type { CoreEngine } from "../../../core/api";
import type {
  CoreSandbox,
  SandboxTargetId,
} from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
  skillMarkdown,
} from "../../../core/testing/skill-fixtures";
import { showUpdates, tab } from "./loadout-queries";
import { renderLoadout, type RenderedLoadout } from "./render-loadout";

export function revisedFiles(name: string) {
  return {
    "SKILL.md": skillMarkdown(`name: ${name}\ndescription: Revised ${name}.`),
  };
}

// Coming back to the window reads the Library again.
export function watchReads(engine: CoreEngine) {
  const getLibraryOverview = vi.fn<typeof engine.getLibraryOverview>(
    engine.getLibraryOverview
  );

  return {
    engine: { ...engine, getLibraryOverview },
    async comeBack() {
      getLibraryOverview.mockClear();
      await fireEvent.focus(window);
      await waitFor(() => expect(getLibraryOverview).toHaveResolved());
    },
  };
}

export function row(name: string) {
  return screen.getByRole("listitem", { name });
}

export interface OpenedUpdates extends RenderedLoadout {
  user: UserEvent;
  click(name: string): Promise<void>;
}

export function updatesPageSteps(sandbox: CoreSandbox) {
  async function openUpdates(
    engine: CoreEngine = sandbox.launchEngine()
  ): Promise<OpenedUpdates> {
    const user = userEvent.setup();
    const rendered = renderLoadout(engine);
    await showUpdates(user);
    await screen.findByRole("button", { name: "Check now" });

    return {
      user,
      ...rendered,
      click: async (name: string) =>
        user.click(await screen.findByRole("button", { name })),
    };
  }

  // Installs each Skill, then publishes and finds a newer version of it.
  async function installOutdated(
    names: string[],
    targetIds: SandboxTargetId[]
  ) {
    for (const name of names) {
      await sandbox.installSkill(
        `acme/${name}`,
        namedSkillFiles(name),
        targetIds
      );
      sandbox.github.publish(`acme/${name}`, { files: revisedFiles(name) });
    }

    const engine = sandbox.launchEngine();
    await engine.checkForUpdates();

    return engine;
  }

  // On in three AI tools, modified in two of them, with a new version waiting.
  async function installWithModifiedCopies(others: string[] = []) {
    await sandbox.enableTargets("claude-code", "cursor", "codex");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
      "codex",
    ]);
    sandbox.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
    const modified = await sandbox.modifyBothCopies("pdf-tools");

    return { engine: await installOutdated(others, []), ...modified };
  }

  // The update finds edits made since the page was read. The user is on another
  // screen by then, so its question waits for them.
  async function askWhileAway(
    engine: CoreEngine,
    button: string,
    edit: () => Promise<unknown>
  ): Promise<OpenedUpdates & { comeBack(): Promise<void> }> {
    const pending = gate();
    const { engine: watched, comeBack } = watchReads({
      ...engine,
      async updateSkills(requests) {
        await pending.waiting;

        return engine.updateSkills(requests);
      },
    });
    const page = await openUpdates(watched);
    await edit();
    await page.click(button);
    await page.user.click(tab("Settings"));
    pending.release();
    const manage = screen.getByRole("switch", {
      name: "Manage Skills for Cursor",
    });
    await waitFor(() => expect(manage).not.toHaveAttribute("aria-disabled"));

    return { ...page, comeBack };
  }

  function codexFiles() {
    return filesIn(sandbox.skillFolderIn("codex", "pdf-tools"));
  }

  return {
    openUpdates,
    installOutdated,
    installWithModifiedCopies,
    askWhileAway,
    codexFiles,
  };
}
