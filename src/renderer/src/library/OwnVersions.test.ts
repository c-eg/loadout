import { fireEvent, screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn, removePath } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import {
  expectToast,
  openSkill,
  openTool,
  tab,
  waitForSwitch,
} from "../testing/loadout-queries";
import { findFilter } from "../testing/skill-filter";
import {
  toolPageSteps,
  unmanagedFiles,
  undoInCursor,
} from "../testing/tool-page";

const sandbox = useCoreSandbox();
const {
  installCollection,
  installInClaude,
  installUnevenly,
  openCursor,
  turnOnEverything,
  skillsInCursor,
} = toolPageSteps(sandbox);

function findManage() {
  return screen.findByRole("switch", { name: "Manage Skills for Cursor" });
}

function ownVersions() {
  return screen.queryByRole("region", { name: /its own version/ });
}

describe("when the AI tool already has its own version of a Skill", () => {
  it("turns on the rest, then asks about each one", async () => {
    await installInClaude();
    await sandbox.seedTargetFolder("cursor", "beta", unmanagedFiles);
    await sandbox.seedTargetFolder("cursor", "slides", unmanagedFiles);
    const { user, click } = await turnOnEverything();

    const notice = within(
      await screen.findByRole("region", {
        name: "Cursor already had its own version of 2 Skills, so Loadout left them alone.",
      })
    );
    expect(notice.queryByRole("radio", { checked: true })).toBeNull();
    expect(notice.queryByRole("button")).toBeNull();
    const beta = within(
      notice.getByRole("radiogroup", { name: "Cursor’s own beta" })
    );
    const slides = within(
      notice.getByRole("radiogroup", { name: "Cursor’s own slides" })
    );
    await user.click(beta.getByRole("radio", { name: "Replace it" }));
    expect(notice.queryByRole("button")).toBeNull();
    await user.click(slides.getByRole("radio", { name: "Keep it" }));
    expect(
      notice.getByText("Cursor’s own beta will be deleted for good.")
    ).toBeVisible();
    await click("Replace 1 folder");

    await expectToast("Turned on beta in Cursor.");
    expect(await filesIn(sandbox.skillFolderIn("cursor", "beta"))).toEqual(
      namedSkillFiles("beta")
    );
    expect(await filesIn(sandbox.skillFolderIn("cursor", "slides"))).toEqual(
      unmanagedFiles
    );
    // Replacing deleted files, so there is nothing to undo.
    expect(screen.queryByRole("button", { name: undoInCursor })).toBeNull();
  });

  it("stops asking about one that has left the Library", async () => {
    await installInClaude();
    await sandbox.seedTargetFolder("cursor", "beta", unmanagedFiles);
    const engine = sandbox.launchEngine();
    const { user, click } = await turnOnEverything(engine);
    expect(
      await screen.findByRole("region", { name: /its own version/ })
    ).toBeVisible();
    await openTool(user, "All Skills");
    await openSkill(user, "beta");
    await click(/^Remove from Library/);
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Remove from Library" })
    );
    await expectToast("Removed beta from your Library.");
    await openTool(user, "Cursor");
    await vi.waitFor(() =>
      expect(
        screen.queryByRole("region", { name: /its own version/ })
      ).toBeNull()
    );
    // Nor does it ask again once the Skill is back, unless the user wants it there.
    const { skills } = await engine.previewSource("acme/tools");
    const { source } = skills.find(({ name }) => name === "beta")!;
    await engine.installSkills([{ source, targetIds: [] }]);
    await fireEvent.focus(window);
    expect(await findFilter("Off 1")).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: /its own version/ })
    ).toBeNull();
    expect(await filesIn(sandbox.skillFolderIn("cursor", "beta"))).toEqual(
      unmanagedFiles
    );
  });

  it.each([
    "deletes it here",
    "deletes it outside Loadout",
    "turns the tool off",
  ])(
    "doesn't ask again about a later one of that name once the user %s",
    async (what) => {
      await installInClaude();
      const folder = await sandbox.seedTargetFolder(
        "cursor",
        "beta",
        unmanagedFiles
      );

      function seedAnother() {
        return sandbox.seedTargetFolder("cursor", "beta", {
          ...unmanagedFiles,
          "later.md": "another one",
        });
      }

      const engine = sandbox.launchEngine();
      const { user, click } = await turnOnEverything({
        ...engine,
        async removeUnmanagedSkill(request) {
          const outcome = await engine.removeUnmanagedSkill(request);

          // It can be there before Loadout looks again.
          if (outcome.kind === "removed") {
            await seedAnother();
          }

          return outcome;
        },
      });
      await vi.waitFor(() => expect(ownVersions()).toBeVisible());
      const steps = {
        "deletes it here": async () => {
          await openTool(user, "All Skills");
          const own = await screen.findByRole("listitem", {
            name: "beta, added outside Loadout",
          });
          await user.click(within(own).getByRole("button", { name: /^beta/ }));
          await click(/^Delete/);
          const dialog = await screen.findByRole("alertdialog");
          await user.click(
            within(dialog).getByRole("button", { name: "Delete" })
          );
          await expectToast("Deleted beta from Cursor.");
        },
        "deletes it outside Loadout": async () => {
          await removePath(folder);
          await fireEvent.focus(window);
          await vi.waitFor(() => expect(ownVersions()).toBeNull());
        },
        "turns the tool off": async () => {
          await user.click(tab("Settings"));
          await user.click(await findManage());
          await click(/^Leave them/);
          await waitForSwitch("Manage Skills for Cursor", "off");
          await user.click(await findManage());
          await waitForSwitch("Manage Skills for Cursor", "on");
        },
      };
      await steps[what as keyof typeof steps]();
      await seedAnother();
      await fireEvent.focus(window);
      await user.click(tab("Library"));
      await openTool(user, "All Skills");
      expect(
        await screen.findByRole("listitem", {
          name: "beta, added outside Loadout",
        })
      ).toBeVisible();
      await openTool(user, "Cursor");
      expect(ownVersions()).toBeNull();
    }
  );

  it.each([
    { what: "the AI tool's folder", unseen: [{ targetId: "cursor" as const }] },
    {
      what: "that Skill's folder",
      unseen: [{ targetId: "cursor" as const, skillName: "beta" }],
    },
  ])(
    "goes on asking, answer and all, while Loadout can't look into $what",
    async ({ unseen }) => {
      await installInClaude();
      await sandbox.seedTargetFolder("cursor", "beta", unmanagedFiles);
      const engine = sandbox.launchEngine();
      const looks: string[] = [];
      const { user } = await turnOnEverything({
        ...engine,
        async getLibraryOverview() {
          const overview = await engine.getLibraryOverview();

          if (!looks.length) {
            return overview;
          }

          return {
            ...overview,
            // Show that this look has arrived.
            warnings: [...looks],
            ...(looks.at(-1) === "It failed." && {
              unmanagedSkills: [],
              unseen,
            }),
          };
        },
      });
      await vi.waitFor(() => expect(ownVersions()).toBeVisible());
      await user.click(screen.getByRole("radio", { name: "Replace it" }));

      for (const look of ["It failed.", "It worked."]) {
        looks.push(look);
        await fireEvent.focus(window);
        await expectToast(look);
        expect(ownVersions()).toBeVisible();
        expect(screen.getByRole("radio", { name: "Replace it" })).toBeChecked();
      }
    }
  );

  it("turns on no more than it said, even if a folder has gone since", async () => {
    await installInClaude();
    await sandbox.seedTargetFolder("cursor", "beta", unmanagedFiles);
    const { choose, click } = await openCursor();
    await choose(/^Every Skill/);
    await removePath(sandbox.skillFolderIn("cursor", "beta"));
    await click("Continue");
    await expectToast("Turned on 2 Skills in Cursor.");
    expect(await findFilter("Off 1")).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: /its own version/ })
    ).toBeNull();
    expect(await skillsInCursor()).toEqual(["alpha", "slides"]);
  });

  it("answers for all of them at once and changes nothing when they're kept", async () => {
    await installInClaude();

    for (const name of ["alpha", "beta", "slides"]) {
      await sandbox.seedTargetFolder("cursor", name, unmanagedFiles);
    }

    // None of them can be turned on yet.
    const { click } = await turnOnEverything();
    await click("Keep all");
    expect(screen.getByText("Nothing will change.")).toBeVisible();
    await click("Done");
    expect(
      screen.queryByRole("region", { name: /its own version/ })
    ).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();

    for (const name of ["alpha", "beta", "slides"]) {
      expect(await filesIn(sandbox.skillFolderIn("cursor", name))).toEqual(
        unmanagedFiles
      );
    }
  });

  it("never carries an answer over to another AI tool", async () => {
    await sandbox.enableTargets("cursor", "codex");
    await installCollection("acme/tools", ["alpha", "beta"], []);

    for (const id of ["cursor", "codex"] as const) {
      await sandbox.seedTargetFolder(id, "alpha", unmanagedFiles);
    }

    const { user, click, choose } = await turnOnEverything();
    await screen.findByRole("region", { name: /^Cursor already had/ });
    await openTool(user, "OpenAI Codex");
    await choose(/^Every Skill/);
    await click("Continue");
    await screen.findByRole("region", { name: /^OpenAI Codex already had/ });
    await openTool(user, "Cursor");
    await user.click(screen.getByRole("radio", { name: "Replace it" }));
    await openTool(user, "OpenAI Codex");
    const notice = within(
      screen.getByRole("region", { name: /^OpenAI Codex already had/ })
    );
    expect(notice.queryByRole("radio", { checked: true })).toBeNull();
    expect(notice.queryByRole("button")).toBeNull();
  });

  it("asks again about a folder that changed after the user chose to replace it", async () => {
    await installInClaude();
    await sandbox.seedTargetFolder("cursor", "beta", unmanagedFiles);
    const { user, click } = await turnOnEverything();
    await user.click(await screen.findByRole("radio", { name: "Replace it" }));
    const edited = { ...unmanagedFiles, "notes.md": "written since" };
    await sandbox.seedTargetFolder("cursor", "beta", edited);
    await click("Replace 1 folder");
    await expectToast(
      "beta changed since you chose, so Loadout left Cursor’s own version alone. Choose again."
    );
    await vi.waitFor(() =>
      expect(
        screen.getByRole("radio", { name: "Replace it" })
      ).not.toBeChecked()
    );
    expect(await filesIn(sandbox.skillFolderIn("cursor", "beta"))).toEqual(
      edited
    );
  });

  it.skipIf(process.platform === "linux")(
    "asks about a folder whose name differs only in letter case",
    async () => {
      await installInClaude();
      await sandbox.seedTargetFolder("cursor", "BETA", unmanagedFiles);
      const { user, click } = await turnOnEverything();
      await user.click(
        within(
          await screen.findByRole("radiogroup", { name: "Cursor’s own beta" })
        ).getByRole("radio", { name: "Replace it" })
      );
      await click("Replace 1 folder");
      await expectToast("Turned on beta in Cursor.");
      expect(await skillsInCursor()).toEqual(["alpha", "beta", "slides"]);
    }
  );

  it("keeps the question while the user turns Skills on elsewhere", async () => {
    await installInClaude();
    await sandbox.seedTargetFolder("cursor", "beta", unmanagedFiles);
    await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), []);
    const { user, click } = await turnOnEverything();
    const notice = { name: /its own version of 1 Skill/ };
    expect(await screen.findByRole("region", notice)).toBeVisible();
    await findFilter("On 3");
    await openTool(user, "Claude Code");
    expect(screen.queryByRole("region", notice)).toBeNull();
    await click("Turn on from studio/notes");
    await expectToast("Turned on notes in Claude Code.");
    await openTool(user, "Cursor");
    expect(screen.getByRole("region", notice)).toBeVisible();
  });

  it("explains a folder that isn't a Skill, without offering to replace it", async () => {
    await installInClaude();
    await sandbox.seedTargetFolder("cursor", "slides", { "notes.md": "mine" });
    await turnOnEverything();
    await expectToast(
      "Turned on 2 Skills in Cursor. Cursor already has a folder named slides that isn't a Skill, and Loadout won't overwrite it. Move or rename that folder, then try again."
    );
    expect(
      screen.queryByRole("region", { name: /its own version/ })
    ).toBeNull();
  });

  it("still asks when the Library can't be read again yet", async () => {
    await installInClaude();
    await sandbox.seedTargetFolder("cursor", "beta", unmanagedFiles);
    const engine = sandbox.launchEngine();
    let failing = false;
    await turnOnEverything({
      ...engine,
      async turnOnSkills(request) {
        failing = true;

        return engine.turnOnSkills(request);
      },
      async getLibraryOverview() {
        if (!failing) {
          return engine.getLibraryOverview();
        }

        failing = false;
        throw new Error("busy");
      },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("busy");
    await fireEvent.focus(window);
    expect(
      await screen.findByRole("region", { name: /its own version of 1 Skill/ })
    ).toBeVisible();
  });

  it("only asks about one switch while the AI tool has its own", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("cursor", "slides", unmanagedFiles);
    const engine = sandbox.launchEngine();
    const pending = gate();
    const getLibraryOverview = vi.fn<typeof engine.getLibraryOverview>(
      engine.getLibraryOverview
    );
    const { user } = await openCursor({
      ...engine,
      getLibraryOverview,
      async setSkillActiveInTarget(change) {
        const outcome = await engine.setSkillActiveInTarget(change);
        await pending.waiting;

        return outcome;
      },
    });
    await user.click(screen.getByRole("button", { name: "studio/slides" }));
    await user.click(screen.getByRole("switch", { name: "slides in Cursor" }));
    await user.click(tab("Settings"));
    pending.release();
    await vi.waitFor(() =>
      expect(
        screen.getByRole("switch", { name: "Manage Skills for Cursor" })
      ).not.toHaveAttribute("aria-disabled")
    );
    await removePath(sandbox.skillFolderIn("cursor", "slides"));
    getLibraryOverview.mockClear();
    await fireEvent.focus(window);
    await vi.waitFor(() => expect(getLibraryOverview).toHaveResolved());
    await user.click(tab("Library"));
    expect(
      screen.getByRole("switch", { name: "slides in Cursor" })
    ).not.toHaveAccessibleDescription();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("drops that question however the Library is read again", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("cursor", "slides", unmanagedFiles);
    sandbox.github.publish("studio/notes", {
      files: { ...namedSkillFiles("notes"), "new.md": "new" },
    });
    const engine = sandbox.launchEngine();
    await engine.checkForUpdates();
    const asking = gate();
    const pending = gate();
    const { user, click } = await openCursor({
      ...engine,
      async setSkillActiveInTarget(change) {
        const outcome = await engine.setSkillActiveInTarget(change);
        asking.release();
        await pending.waiting;

        return outcome;
      },
    });
    await user.click(screen.getByRole("button", { name: "studio/slides" }));
    await user.click(screen.getByRole("switch", { name: "slides in Cursor" }));
    await openTool(user, "Updates");
    await asking.waiting;
    pending.release();
    await removePath(sandbox.skillFolderIn("cursor", "slides"));
    await sandbox.seedTargetFolder("cursor", "notes", { "local.md": "mine" });
    // This update finds edits, and reads the Library to ask about them.
    await vi.waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Update notes" })
      ).not.toHaveAttribute("aria-disabled")
    );
    await click("Update notes");
    await screen.findByRole("alertdialog", {
      name: "notes was modified in Cursor",
    });
    await click("Cancel");
    await openTool(user, "Cursor");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks before one switch replaces it, starting on the safe answer", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("cursor", "slides", unmanagedFiles);
    const { user } = await openCursor();
    await user.click(screen.getByRole("button", { name: "studio/slides" }));
    const toggle = screen.getByRole("switch", { name: "slides in Cursor" });
    expect(toggle).toHaveAccessibleDescription("Has its own version");
    await user.click(toggle);
    const dialog = within(
      await screen.findByRole("alertdialog", {
        name: "Cursor already has its own slides",
      })
    );
    expect(dialog.getByRole("button", { name: "Keep it" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveFocus();
    expect(toggle).not.toBeChecked();

    await user.keyboard(" ");
    await user.click(await screen.findByRole("button", { name: "Replace it" }));
    await waitForSwitch("slides in Cursor", "on");
    expect(await filesIn(sandbox.skillFolderIn("cursor", "slides"))).toEqual(
      slidesFiles
    );
  });
});
