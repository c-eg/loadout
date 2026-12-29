import { readdir } from "node:fs/promises";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { expectToast, findSkillRow } from "../testing/loadout-queries";
import { skillPageSteps, answer } from "../testing/skill-page";

const sandbox = useCoreSandbox();
const { openNotes } = skillPageSteps(sandbox);

describe("a Skill added outside Loadout", () => {
  it("shows each folder and opens it", async () => {
    const engine = sandbox.launchEngine();
    const { user, page } = await openNotes({
      ...engine,
      openUnmanagedSkillFolder: vi
        .fn<typeof engine.openUnmanagedSkillFolder>(
          engine.openUnmanagedSkillFolder
        )
        .mockRejectedValueOnce(new Error("no file manager is available")),
    });
    const folder = sandbox.skillFolderIn("cursor", "notes");
    expect(within(page).getByText("Build slide decks.")).toBeVisible();
    expect(
      within(page).getByRole("listitem", { name: "Cursor" })
    ).toHaveTextContent(folder);
    const open = within(page).getByRole("button", {
      name: "Open folder for notes in Cursor",
    });
    await user.click(open);
    await expectToast(
      "Loadout couldn't open the notes folder: no file manager is available"
    );
    await user.click(open);
    await vi.waitFor(() => expect(sandbox.openedFolders).toEqual([folder]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("deletes one folder at a time, only after asking", async () => {
    const { user, page } = await openNotes();

    function remove(name: string) {
      return within(page).getByRole("button", {
        name: `Delete… notes from ${name}`,
      });
    }

    const title = "Delete notes from Cursor?";
    const trigger = remove("Cursor");
    await user.click(trigger);
    expect(
      await screen.findByRole("alertdialog", { name: title })
    ).toHaveAccessibleDescription(
      `This deletes ${sandbox.skillFolderIn("cursor", "notes")} from your computer for good. Loadout didn’t add this Skill, so it can’t put it back.`
    );
    await answer(user, title, "Cancel");
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    await answer(user, title, "Delete");
    await expectToast("Deleted notes from Cursor.");
    await vi.waitFor(() => expect(trigger).not.toBeInTheDocument());
    // The row that is left takes over from the one that went.
    expect(
      within(page).getByRole("button", {
        name: "Open folder for notes in Claude Code",
      })
    ).toHaveFocus();
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);

    await user.click(remove("Claude Code"));
    await answer(user, "Delete notes from Claude Code?", "Delete");
    await vi.waitFor(() => expect(page).not.toBeInTheDocument());
    expect(await findSkillRow("pdf-tools")).toBeVisible();
    expect(
      screen.queryByRole("region", { name: "Added outside Loadout" })
    ).toBeNull();
  });
});
