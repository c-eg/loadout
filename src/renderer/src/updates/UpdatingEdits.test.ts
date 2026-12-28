import { screen, waitFor, within } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import type { LibraryOverview } from "../../../core/api";
import {
  delayBranchResponse,
  useCoreSandbox,
} from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
} from "../../../core/testing/skill-fixtures";
import { expectToast, openTool, tab } from "../testing/loadout-queries";
import {
  updatesPageSteps,
  revisedFiles,
  watchReads,
  row,
} from "../testing/updates-page";

const sandbox = useCoreSandbox();
const {
  openUpdates,
  installOutdated,
  installWithEdits,
  askWhileAway,
  codexFiles,
} = updatesPageSteps(sandbox);

describe("new versions", () => {
  it("asks what to do with edits when that Skill is updated", async () => {
    const { engine, cursor, claude } = await installWithEdits();
    const { user, click } = await openUpdates(engine);
    const update = screen.getByRole("button", { name: "Update… pdf-tools" });
    expect(within(row("pdf-tools")).getAllByRole("button")).toEqual([update]);
    await user.click(update);
    const title = { name: "pdf-tools was modified in Claude Code and Cursor" };
    expect(
      await screen.findByRole("alertdialog", title)
    ).toHaveAccessibleDescription(
      "Keep the modified copies and Claude Code and Cursor go on using them. Loadout stops managing those copies. Or use the new version, which deletes the modified copies for good."
    );
    await click("Cancel");
    expect(update).toHaveFocus();
    expect(await codexFiles()).toEqual(pdfToolsFiles);
    await user.click(update);
    await click("Use the new version");
    await expectToast("Updated pdf-tools.");
    for (const files of [codexFiles(), filesIn(claude), filesIn(cursor)])
      expect(await files).toEqual(revisedPdfToolsFiles);
    expect(
      await screen.findByRole("heading", { name: "Everything is up to date" })
    ).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("updates the other copies when the edits are kept", async () => {
    const { engine, cursor, claude } = await installWithEdits();
    const { click } = await openUpdates(engine);
    await click("Update… pdf-tools");
    await click("Keep the modified copies");
    await expectToast(
      "Updated pdf-tools. Loadout no longer updates the copies in Claude Code and Cursor."
    );
    expect(await codexFiles()).toEqual(revisedPdfToolsFiles);
    expect(await filesIn(claude)).toMatchObject({ local: "also mine" });
    expect(await filesIn(cursor)).toMatchObject({ local: "mine" });
    expect((await engine.listLibrarySkills())[0]?.activeTargets).toMatchObject([
      { id: "codex", copy: "synced" },
    ]);
  });

  it("keeps the edits if the new version can't be installed", async () => {
    const { engine, cursor, claude } = await installWithEdits();
    const { click } = await openUpdates({
      ...engine,
      updateSkills: () => Promise.reject(new Error("the disk is full")),
    });
    await click("Update… pdf-tools");
    await click("Use the new version");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't apply the update: the disk is full"
    );
    expect(await filesIn(claude)).toMatchObject({ local: "also mine" });
    expect(await filesIn(cursor)).toMatchObject({ local: "mine" });
  });

  it("asks about edits made since the page was read, before updating any", async () => {
    await sandbox.enableTargets("cursor");
    const engine = await installOutdated(["alpha", "beta"], ["cursor"]);
    const { click } = await openUpdates(engine);
    const copy = await sandbox.seedTargetFolder("cursor", "alpha", {
      notes: "mine",
    });
    await click("Update all 2");
    const title = { name: "1 Skill was modified outside Loadout" };
    expect(
      await screen.findByRole("alertdialog", title)
    ).toHaveAccessibleDescription(
      "alpha in Cursor Updating all 2 deletes the modified copy for good."
    );
    await click("Cancel");
    expect(await engine.listLibrarySkills()).toMatchObject([
      { name: "alpha", update: { kind: "available" } },
      { name: "beta", update: { kind: "available" } },
    ]);

    await click("Update all 2…");
    await click("Update the other one");
    await expectToast("Updated beta.");
    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: "beta" })).toBeNull()
    );
    expect(
      within(row("alpha")).getByRole("button", { name: "Update… alpha" })
    ).toBeVisible();
    expect(await filesIn(copy)).toEqual({
      ...namedSkillFiles("alpha"),
      notes: "mine",
    });
  });

  it("asks again if another Skill was edited after the user answered", async () => {
    await sandbox.enableTargets("cursor");
    const engine = await installOutdated(["alpha", "beta"], ["cursor"]);
    await sandbox.seedTargetFolder("cursor", "alpha", { notes: "mine" });
    const { click } = await openUpdates(engine);
    await click("Update all 2…");
    const beta = await sandbox.seedTargetFolder("cursor", "beta", {
      notes: "also mine",
    });
    await click("Update the other one");
    const title = { name: "beta was modified in Cursor" };
    expect(
      await screen.findByRole("alertdialog", title)
    ).toHaveAccessibleDescription(
      /^The files have changed since you were asked\. /
    );
    expect(await filesIn(beta)).toMatchObject({ notes: "also mine" });
  });

  it.each([
    {
      what: "where the rest of an old copy is, if something was still using it",
      notes: {
        leftovers: [
          {
            skillName: "alpha",
            target: { id: "cursor", name: "Cursor" },
            folder: "C:/skills/.old",
          },
        ],
      } satisfies Partial<LibraryOverview>,
      message:
        "Something was still using the old alpha in Cursor, so Loadout couldn't delete all of it. The rest is in C:/skills/.old.",
    },
    {
      what: "some copies stay out of date",
      notes: { outdated: true } satisfies Partial<LibraryOverview>,
      message: "Some Skills couldn't be updated.",
    },
    {
      what: "a save was lost",
      notes: { warnings: ["Something was saved to notes.md. It is lost."] },
      message: "Something was saved to notes.md. It is lost.",
    },
  ])(
    "says once $what, for as long as it's true",
    async ({ notes, message }) => {
      await sandbox.enableTargets("cursor");
      const real = await installOutdated(["alpha"], ["cursor"]);
      let now: Partial<LibraryOverview> = {};
      const { engine, comeBack } = watchReads({
        ...real,
        getLibraryOverview: async () => ({
          ...(await real.getLibraryOverview()),
          ...now,
        }),
      });
      const { user, click } = await openUpdates(engine);
      now = notes;
      await comeBack();
      await expectToast(message);
      await click(`Dismiss notification: ${message}`);
      await comeBack();
      await openTool(user, "All Skills");
      expect(screen.queryByText(message)).toBeNull();
      // Once it happens again, it is news again. Until it is over.
      now = {};
      await comeBack();
      await openTool(user, "Updates");
      now = notes;
      await comeBack();
      await expectToast(message);
      now = {};
      await comeBack();
      await waitFor(() => expect(screen.queryByText(message)).toBeNull());
    }
  );

  it.each([
    { names: ["alpha"], ask: "Update alpha", agree: "Use the new version" },
    { names: ["alpha", "beta"], ask: "Update all 2", agree: "Update all 2" },
  ])(
    "only covers the edits there were when it asked: $ask",
    async ({ names, ask, agree }) => {
      await sandbox.enableTargets("cursor");
      const { user, click, comeBack } = await askWhileAway(
        await installOutdated(names, ["cursor"]),
        ask,
        () => sandbox.seedTargetFolder("cursor", "alpha", { notes: "mine" })
      );
      const later = { notes: "mine", "later.md": "written since" };
      const alpha = await sandbox.seedTargetFolder("cursor", "alpha", later);
      await comeBack();
      await user.click(tab("Library"));
      const dialog = await screen.findByRole("alertdialog");
      expect(dialog).not.toHaveAccessibleDescription(/changed since/);
      await click(agree);
      await waitFor(() =>
        expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
          /^The files have changed since you were asked\. /
        )
      );
      expect(await filesIn(alpha)).toMatchObject(later);
      await click(agree);
      await expectToast(
        names.length > 1 ? "Updated 2 Skills." : "Updated alpha."
      );
      expect(await filesIn(alpha)).toEqual(revisedFiles("alpha"));
    }
  );

  it("says so if a newer version arrives while it waits for an answer", async () => {
    await sandbox.enableTargets("cursor");
    await installOutdated(["alpha"], ["cursor"]);
    let now = Date.now();
    const engine = sandbox.launchEngine(undefined, () => now);
    const { user, click, comeBack } = await askWhileAway(
      engine,
      "Update alpha",
      () => sandbox.seedTargetFolder("cursor", "alpha", { notes: "mine" })
    );
    const newest = { ...revisedFiles("alpha"), "newest.md": "newest" };
    sandbox.github.publish("acme/alpha", { files: newest });
    now += 120_000;
    await engine.checkForUpdates();
    await comeBack();
    await user.click(tab("Library"));
    await waitFor(() =>
      expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
        /^The files have changed since you were asked\. /
      )
    );
    await click("Use the new version");
    await expectToast("Updated alpha.");
    expect(await filesIn(sandbox.skillFolderIn("cursor", "alpha"))).toEqual(
      newest
    );
  });

  it("says it again if another save is lost the same way", async () => {
    await sandbox.enableTargets("cursor");
    const real = await installOutdated(["alpha"], ["cursor"]);
    const lost = "Something was saved to notes.md. It is lost.";
    let warnings = [lost];
    const { engine, comeBack } = watchReads({
      ...real,
      getLibraryOverview: async () => ({
        ...(await real.getLibraryOverview()),
        warnings,
      }),
    });
    const { click } = await openUpdates(engine);
    await expectToast(lost);
    await click(`Dismiss notification: ${lost}`);
    expect(screen.queryByText(lost)).toBeNull();
    warnings = [lost, lost];
    await comeBack();
    await expectToast(lost);
  });

  it("asks again about edits saved while the update was downloading, wherever the user is", async () => {
    const { cursor, claude } = await installWithEdits();
    const download = delayBranchResponse(sandbox);
    const { engine, comeBack } = watchReads(sandbox.launchEngine());
    const { user, click } = await openUpdates(engine);
    await click("Update… pdf-tools");
    await click("Use the new version");
    await download.started;
    await user.click(tab("Settings"));
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "later.md": "written since",
    });
    download.release();
    const manage = screen.getByRole("switch", {
      name: "Manage Skills for Cursor",
    });
    await waitFor(() => expect(manage).not.toHaveAttribute("aria-disabled"));
    // Reading the Library again doesn't make it a new question.
    await comeBack();
    await user.click(tab("Library"));
    await waitFor(() =>
      expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
        /^The files have changed since you were asked\. /
      )
    );
    expect(await filesIn(cursor)).toMatchObject({
      local: "mine",
      "later.md": "written since",
    });
    expect(await filesIn(claude)).toMatchObject({ local: "also mine" });
    expect(await codexFiles()).toEqual(pdfToolsFiles);
    await click("Use the new version");
    await expectToast("Updated pdf-tools.");
    expect(await filesIn(cursor)).toEqual(revisedPdfToolsFiles);
  });

  it("explains an update that needs an answer when it can't read the Library to ask", async () => {
    await sandbox.enableTargets("cursor");
    const engine = await installOutdated(["alpha"], ["cursor"]);
    let failing = false;
    const { click } = await openUpdates({
      ...engine,
      async updateSkills(requests) {
        failing = true;
        return engine.updateSkills(requests);
      },
      async getLibraryOverview() {
        if (!failing) return engine.getLibraryOverview();
        failing = false;
        throw new Error("busy");
      },
    });
    await sandbox.seedTargetFolder("cursor", "alpha", { notes: "mine" });
    await click("Update alpha");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't apply the update: busy"
    );
    await click("Update… alpha");
    expect(await screen.findByRole("alertdialog")).toBeVisible();
  });

  it("still explains a failure once the Library can be read again", async () => {
    const engine = await installOutdated(["alpha"], []);
    let failing = false;
    const { click } = await openUpdates({
      ...engine,
      async updateSkills() {
        failing = true;
        throw new Error("Original preserved at C:/somewhere");
      },
      getLibraryOverview: () =>
        failing
          ? Promise.reject(new Error("busy"))
          : engine.getLibraryOverview(),
    });
    await click("Update alpha");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't open your Library: busy"
    );
    failing = false;
    await click("Try again");
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Original preserved at C:/somewhere"
      )
    );
  });
});
