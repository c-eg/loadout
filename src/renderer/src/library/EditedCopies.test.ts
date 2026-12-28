import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fireEvent, screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { expectToast, tab, waitForSwitch } from "../testing/loadout-queries";
import { skillPageSteps, editedFiles, answer } from "../testing/skill-page";

const sandbox = useCoreSandbox();
const { openPdfTools, openNotes, installInClaudeAndCursor, cursorFiles } =
  skillPageSteps(sandbox);

describe("a copy modified outside Loadout", () => {
  const resolveCursor = "Resolve… pdf-tools in Cursor";
  const edited = "pdf-tools was modified in Cursor";

  it("shows up when Loadout regains focus, unless only the OS added files", async () => {
    await installInClaudeAndCursor();
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      ".DS_Store": "Finder view settings",
      "reference/Thumbs.db": "Explorer thumbnails",
    });
    const { within: page } = await openPdfTools();
    expect(page.queryByText(/outside Loadout/)).toBeNull();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    await fireEvent.focus(window);
    expect(
      await page.findByRole("button", { name: resolveCursor })
    ).toBeVisible();
    expect(
      page.getByRole("switch", { name: "Cursor" })
    ).toHaveAccessibleDescription("Modified outside Loadout");
    expect(
      page.getByRole("switch", { name: "Claude Code" })
    ).not.toHaveAccessibleDescription();
  });

  it("keeps the edits and hands the copy over", async () => {
    await installInClaudeAndCursor();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    const { user, within: page } = await openPdfTools();
    const resolve = page.getByRole("button", { name: resolveCursor });
    await user.click(resolve);
    expect(
      await screen.findByRole("alertdialog", { name: edited })
    ).toHaveAccessibleDescription(
      "Keep the modified copy and Cursor goes on using it. Loadout stops managing that copy. Or go back to the version in your Library, which deletes the modified copy for good."
    );
    await answer(user, edited, "Cancel");
    expect(resolve).toHaveFocus();
    await user.click(resolve);
    await answer(user, edited, "Keep the modified copy");
    await expectToast(
      "Kept the modified copy of pdf-tools in Cursor. Loadout no longer updates that copy."
    );
    await waitForSwitch("Cursor", "off");
    expect(
      page.getByRole("switch", { name: "Cursor" })
    ).toHaveAccessibleDescription("Has its own");
    expect(resolve).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(await cursorFiles()).toEqual(editedFiles);
  });

  it("asks again about newer edits, however often there are more", async () => {
    await installInClaudeAndCursor();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    const engine = sandbox.launchEngine();
    const pending = gate();
    const getLibraryOverview = vi.fn<typeof engine.getLibraryOverview>(
      engine.getLibraryOverview
    );
    const { user, within: page } = await openPdfTools({
      ...engine,
      getLibraryOverview,
      async restoreTargetCopy(request) {
        await pending.waiting;
        return engine.restoreTargetCopy(request);
      },
    });
    const write = (notes: string) =>
      sandbox.seedTargetFolder("cursor", "pdf-tools", { "later.md": notes });
    const askedAgain = () =>
      vi.waitFor(() =>
        expect(
          screen.getByRole("alertdialog", { name: edited })
        ).toHaveAccessibleDescription(
          /^The files have changed since you were asked\. /
        )
      );
    await user.click(page.getByRole("button", { name: resolveCursor }));
    await answer(user, edited, "Use the Library version");
    await user.click(tab("Settings"));
    await write("while it was busy");
    pending.release();
    const manage = screen.getByRole("switch", {
      name: "Manage Skills for Cursor",
    });
    await vi.waitFor(() => expect(manage).not.toHaveAttribute("aria-disabled"));
    // More edits while the question waits, which the window notices.
    await write("while it waited");
    getLibraryOverview.mockClear();
    await fireEvent.focus(window);
    await vi.waitFor(() => expect(getLibraryOverview).toHaveResolved());
    await user.click(tab("Library"));
    await askedAgain();
    await answer(user, edited, "Use the Library version");
    await askedAgain();
    expect(await cursorFiles()).toEqual({
      ...editedFiles,
      "later.md": "while it waited",
    });
    await answer(user, edited, "Use the Library version");
    await expectToast(
      "Replaced pdf-tools in Cursor with the version in your Library."
    );
    expect(await cursorFiles()).toEqual(pdfToolsFiles);
  });

  it("resolves each AI tool's copy on its own", async () => {
    await installInClaudeAndCursor();
    const { claude } = await sandbox.modifyBothCopies("pdf-tools");
    const { user, within: page } = await openPdfTools();
    await user.click(page.getByRole("button", { name: resolveCursor }));
    await answer(user, edited, "Use the Library version");
    await expectToast(
      "Replaced pdf-tools in Cursor with the version in your Library."
    );
    await vi.waitFor(() =>
      expect(page.queryByRole("button", { name: resolveCursor })).toBeNull()
    );
    expect(page.getByRole("switch", { name: "Cursor" })).toBeChecked();
    expect(await cursorFiles()).toEqual(pdfToolsFiles);
    expect(
      page.getByRole("button", { name: "Resolve… pdf-tools in Claude Code" })
    ).toBeVisible();
    expect(await filesIn(claude)).toMatchObject({ local: "also mine" });
  });

  it("doesn't take focus from another screen once it is resolved", async () => {
    await installInClaudeAndCursor();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    const engine = sandbox.launchEngine();
    const pending = gate();
    const { user, within: page } = await openPdfTools({
      ...engine,
      async restoreTargetCopy(request) {
        await pending.waiting;
        return engine.restoreTargetCopy(request);
      },
    });
    const resolve = page.getByRole("button", { name: resolveCursor });
    await user.click(resolve);
    await answer(user, edited, "Use the Library version");
    expect(resolve).toHaveAttribute("aria-disabled", "true");
    await user.click(tab("Settings"));
    pending.release();
    await expectToast(
      "Replaced pdf-tools in Cursor with the version in your Library."
    );
    await vi.waitFor(() => expect(resolve).not.toBeInTheDocument());
    expect(tab("Settings")).toHaveFocus();
  });

  it("warns before its switch deletes edits made since the page opened", async () => {
    await installInClaudeAndCursor();
    const { user, within: page } = await openPdfTools();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    const cursor = page.getByRole("switch", { name: "Cursor" });
    const title = "Turn off pdf-tools in Cursor?";
    await user.click(cursor);
    expect(
      await screen.findByRole("alertdialog", { name: title })
    ).toHaveAccessibleDescription(
      "That copy was modified outside Loadout. Turning it off deletes the modified copy for good."
    );
    await answer(user, title, "Cancel");
    expect(cursor).toBeChecked();
    expect(cursor).toHaveFocus();
    expect(await cursorFiles()).toEqual(editedFiles);
  });

  it("deletes the edits when the user agrees to", async () => {
    await installInClaudeAndCursor();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    const { user, within: page } = await openPdfTools();
    await user.click(page.getByRole("switch", { name: "Cursor" }));
    await answer(user, "Turn off pdf-tools in Cursor?", "Delete and turn off");
    await waitForSwitch("Cursor", "off");
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
  });
});

async function expectAskedAgain(title: string) {
  await vi.waitFor(() =>
    expect(
      screen.getByRole("alertdialog", { name: title })
    ).toHaveAccessibleDescription(
      /^The files have changed since you were asked\. /
    )
  );
}

describe("an answer about files that have changed since", () => {
  const later = { "later.md": "written since" };
  it.each([
    {
      ask: "Resolve… pdf-tools in Cursor",
      role: "button",
      title: "pdf-tools was modified in Cursor",
      agree: "Use the Library version",
      done: () =>
        expectToast(
          "Replaced pdf-tools in Cursor with the version in your Library."
        ),
      left: { "pdf-tools": pdfToolsFiles },
    },
    {
      ask: "Cursor",
      role: "switch",
      title: "Turn off pdf-tools in Cursor?",
      agree: "Delete and turn off",
      done: () => waitForSwitch("Cursor", "off"),
      left: {},
    },
  ])(
    "keeps the newer edits and asks again after “$agree”",
    async ({ ask, role, title, agree, done, left }) => {
      await installInClaudeAndCursor();
      await sandbox.seedTargetFolder(
        "cursor",
        "pdf-tools",
        pdfToolsLocalChange
      );
      const { user, within: page } = await openPdfTools();
      await user.click(page.getByRole(role, { name: ask }));
      await screen.findByRole("alertdialog", { name: title });
      await sandbox.seedTargetFolder("cursor", "pdf-tools", later);
      await answer(user, title, agree);

      await expectAskedAgain(title);
      expect(await cursorFiles()).toEqual({ ...editedFiles, ...later });

      await answer(user, title, agree);
      await done();
      const skillsFolder = sandbox.skillsFolderOf("cursor");
      expect(
        Object.fromEntries(
          await Promise.all(
            (await readdir(skillsFolder)).map(async (name) => [
              name,
              await filesIn(join(skillsFolder, name)),
            ])
          )
        )
      ).toEqual(left);
    }
  );

  it("keeps the newer files of a Skill added outside Loadout and asks again", async () => {
    const { user, page } = await openNotes();
    const title = "Delete notes from Cursor?";
    await user.click(
      within(page).getByRole("button", { name: "Delete… notes from Cursor" })
    );
    await screen.findByRole("alertdialog", { name: title });
    const notes = await sandbox.seedTargetFolder("cursor", "notes", later);
    await answer(user, title, "Delete");
    await expectAskedAgain(title);
    expect(await filesIn(notes)).toEqual({ ...slidesFiles, ...later });
    await answer(user, title, "Delete");
    await expectToast("Deleted notes from Cursor.");
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
  });

  it("won't remove a Skill that is now on somewhere else too", async () => {
    await installInClaudeAndCursor();
    await sandbox.launchEngine().setTargetEnabled("cursor", false);
    const { user, page } = await openPdfTools();
    const title = "Remove pdf-tools from your Library?";
    await user.click(
      within(page).getByRole("button", { name: /^Remove from Library/ })
    );
    await screen.findByRole("alertdialog", { name: title });
    await sandbox.launchEngine().setTargetEnabled("cursor", true);
    await answer(user, title, "Remove from Library");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't remove pdf-tools from your Library: That would now delete its copy in Cursor too."
    );
    expect(await cursorFiles()).toEqual(pdfToolsFiles);
  });
});
