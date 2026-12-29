import { readdir } from "node:fs/promises";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, waitFor, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn, removePath } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import {
  expectToast,
  openTool,
  showUpdates,
  tab,
  waitForSwitch,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import { updatesPageSteps, row } from "../testing/updates-page";

const sandbox = useCoreSandbox();
const {
  openUpdates,
  installOutdated,
  installWithModifiedCopies,
  askWhileAway,
  codexFiles,
} = updatesPageSteps(sandbox);

afterEach(() => {
  vi.useRealTimers();
});

describe("new versions", () => {
  it("lists what is new, with what changed, and updates one at a time", async () => {
    await sandbox.enableTargets("cursor");
    const installed = await sandbox.installSkill(
      "acme/pdf-tools",
      pdfToolsFiles,
      ["cursor"]
    );
    const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
      files: revisedPdfToolsFiles,
    });
    const engine = await installOutdated(["slides"], []);
    const { user, click } = await openUpdates(engine);
    const pdf = within(row("pdf-tools"));
    expect(pdf.getByText("acme/pdf-tools")).toBeVisible();
    await user.click(
      pdf.getByRole("link", {
        name: "See what changed in pdf-tools (opens in browser)",
      })
    );
    await waitFor(() =>
      expect(sandbox.openedUrls).toEqual([
        `https://github.com/acme/pdf-tools/compare/${installed.source.commitSha}...${commitSha}`,
      ])
    );
    await click("Update pdf-tools");
    await expectToast("Updated pdf-tools.");
    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: "pdf-tools" })).toBeNull()
    );
    // The next Skill's row takes over from the one that went.
    expect(
      within(row("slides")).getByRole("button", { name: "Update slides" })
    ).toHaveFocus();
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      revisedPdfToolsFiles
    );
    await click("Update slides");
    expect(
      await screen.findByRole("heading", { name: "Everything is up to date" })
    ).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("updates everything at once, saying so aloud, and waits its turn", async () => {
    const engine = await installOutdated(["alpha", "beta"], []);
    const pending = gate();
    const updateSkills = vi.fn<typeof engine.updateSkills>(async (requests) => {
      await pending.waiting;

      return engine.updateSkills(requests);
    });
    const { user } = await openUpdates({ ...engine, updateSkills });
    const messages = observeAnnouncements();
    const all = screen.getByRole("button", { name: "Update all" });
    await user.click(all);
    const one = screen.getByRole("button", { name: "Update alpha" });

    for (const button of [all, one]) {
      expect(button).toHaveAttribute("aria-disabled", "true");
      await user.click(button);
    }

    expect(updateSkills).toHaveBeenCalledTimes(1);
    pending.release();
    await expectToast("Updated 2 Skills.");
    await waitFor(() => expect(all).not.toBeInTheDocument());
    expect(messages).toEqual(["Updating Skills…"]);
    expect(await engine.listLibrarySkills()).toMatchObject([
      { description: "Revised alpha." },
      { description: "Revised beta." },
    ]);
  });

  it("asks before updating everything if some have edits, and can leave those out", async () => {
    const { engine, cursor, claude } = await installWithModifiedCopies([
      "slides",
      "notes",
    ]);
    const { user, click } = await openUpdates(engine);
    expect(
      within(row("pdf-tools")).getByText("Modified in Claude Code and Cursor")
    ).toBeVisible();
    expect(within(row("slides")).queryByText(/^Modified/)).toBeNull();
    const all = screen.getByRole("button", { name: "Update all…" });
    await user.click(all);
    const title = { name: "1 Skill was modified outside Loadout" };
    expect(
      await screen.findByRole("alertdialog", title)
    ).toHaveAccessibleDescription(
      "pdf-tools in Claude Code and Cursor Updating all deletes the modified copies for good."
    );
    await click("Cancel");
    expect(all).toHaveFocus();
    await user.click(all);
    await click("Update all except modified");
    await expectToast("Updated 2 Skills.");
    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: "slides" })).toBeNull()
    );
    // The one with edits is untouched, and still waiting.
    expect(
      within(row("pdf-tools")).getByRole("button", {
        name: "Update… pdf-tools",
      })
    ).toBeVisible();
    expect(await codexFiles()).toEqual(pdfToolsFiles);
    expect(await filesIn(claude)).toMatchObject({ local: "also mine" });
    expect(await filesIn(cursor)).toMatchObject({ local: "mine" });
  });

  it("updates everything, edits included, once the user agrees", async () => {
    const { engine, cursor, claude } = await installWithModifiedCopies([
      "slides",
    ]);
    const { click } = await openUpdates(engine);
    await click("Update all…");
    expect(
      await screen.findByRole("button", { name: "Update all except modified" })
    ).toBeVisible();
    await click("Update all");
    await expectToast("Updated 2 Skills.");

    for (const files of [codexFiles(), filesIn(claude), filesIn(cursor)]) {
      expect(await files).toEqual(revisedPdfToolsFiles);
    }

    expect(
      await screen.findByRole("heading", { name: "Everything is up to date" })
    ).toBeVisible();
  });

  it("has no others to offer when every Skill has edits", async () => {
    await sandbox.enableTargets("cursor");
    const engine = await installOutdated(["alpha", "beta"], ["cursor"]);

    for (const name of ["alpha", "beta"]) {
      await sandbox.seedTargetFolder("cursor", name, { notes: "mine" });
    }

    const { click } = await openUpdates(engine);
    await click("Update all…");
    const dialog = within(
      await screen.findByRole("alertdialog", {
        name: "2 Skills were modified outside Loadout",
      })
    );
    expect(
      dialog.getAllByRole("button").map(({ textContent }) => textContent.trim())
    ).toEqual(["Cancel", "Update all"]);
  });

  it("offers one without its edits as one of the others, once they are undone", async () => {
    await sandbox.enableTargets("cursor");
    const { user, click, comeBack } = await askWhileAway(
      await installOutdated(["alpha", "beta"], ["cursor"]),
      "Update all",
      async () => {
        for (const name of ["alpha", "beta"]) {
          await sandbox.seedTargetFolder("cursor", name, { notes: "mine" });
        }
      }
    );
    await removePath(join(sandbox.skillFolderIn("cursor", "alpha"), "notes"));
    await comeBack();
    await user.click(tab("Library"));
    await click("Update all except modified");
    await expectToast("Updated alpha.");
    expect(
      await filesIn(sandbox.skillFolderIn("cursor", "beta"))
    ).toMatchObject({ notes: "mine" });
  });

  it("asks about edits to another Skill that were made while it waited", async () => {
    await sandbox.enableTargets("cursor");
    const { user, click, comeBack } = await askWhileAway(
      await installOutdated(["alpha", "beta"], ["cursor"]),
      "Update all",
      () => sandbox.seedTargetFolder("cursor", "alpha", { notes: "mine" })
    );
    const beta = await sandbox.seedTargetFolder("cursor", "beta", {
      notes: "also mine",
    });
    await comeBack();
    await user.click(tab("Library"));
    await click("Update all");
    await waitFor(() =>
      expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
        /^The files have changed since you were asked\. /
      )
    );
    expect(await filesIn(beta)).toMatchObject({ notes: "also mine" });
  });

  it("drops the question once nothing has edits any more", async () => {
    await sandbox.enableTargets("cursor");
    const { user, comeBack } = await askWhileAway(
      await installOutdated(["alpha", "beta"], ["cursor"]),
      "Update all",
      () => sandbox.seedTargetFolder("cursor", "alpha", { notes: "mine" })
    );
    await removePath(join(sandbox.skillFolderIn("cursor", "alpha"), "notes"));
    await comeBack();
    await waitFor(() => expect(screen.queryByText(/^Modified in/)).toBeNull());
    await user.click(tab("Library"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(
      await screen.findByRole("button", { name: "Update all" })
    ).toBeVisible();
  });

  it("says nothing about copies deleted outside Loadout and leaves them off", async () => {
    await sandbox.enableTargets("cursor");
    const engine = await installOutdated(["alpha"], ["cursor"]);
    await removePath(sandbox.skillFolderIn("cursor", "alpha"));
    const { click } = await openUpdates(engine);
    expect(row("alpha")).not.toHaveTextContent(/Cursor|deleted/);
    await click("Update alpha");
    await expectToast("Updated alpha.");
    expect(
      await screen.findByRole("heading", { name: "Everything is up to date" })
    ).toBeVisible();
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
  });

  it("explains an update that couldn't be made, on this screen only", async () => {
    await sandbox.enableTargets("cursor");
    const engine = await installOutdated(["alpha", "beta"], []);
    await engine.turnOnSkills({ targetId: "cursor", skillNames: ["beta"] });
    const { user, click } = await openUpdates({
      ...engine,
      updateSkills: () => Promise.reject(new Error("the disk is full")),
    });
    await click("Update alpha");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't apply the update: the disk is full"
    );
    await openTool(user, "All Skills");
    expect(screen.queryByRole("alert")).toBeNull();

    // Doing something else there leaves it for when the user comes back.
    await openTool(user, "Cursor");
    await click("acme/alpha");
    await user.click(screen.getByRole("switch", { name: "alpha in Cursor" }));
    await waitForSwitch("alpha in Cursor", "on");
    await showUpdates(user);
    expect(screen.getByRole("alert")).toHaveTextContent("the disk is full");
  });
});

describe("when there is nothing to decide", () => {
  it("doesn't call anything up to date before a check has finished", async () => {
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    await openUpdates();
    expect(screen.getByText("Not checked yet")).toBeVisible();
    expect(
      await screen.findByRole("heading", { name: "No new versions found yet" })
    ).toBeVisible();
  });

  it("takes that back as soon as a Skill arrives that nobody has checked", async () => {
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    const engine = sandbox.launchEngine();
    await engine.checkForUpdates();
    let stale = false;
    await openUpdates({
      ...engine,
      getUpdateCheckState: () =>
        stale ? new Promise(() => {}) : engine.getUpdateCheckState(),
    });
    expect(
      await screen.findByRole("heading", { name: "Everything is up to date" })
    ).toBeVisible();
    stale = true;
    await sandbox.installSkill("acme/notes", namedSkillFiles("notes"), []);
    await fireEvent.focus(window);
    expect(
      await screen.findByRole("heading", { name: "No new versions found yet" })
    ).toBeVisible();
  });

  it("keeps saying how long ago the last check was", async () => {
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const engine = sandbox.launchEngine();
    await engine.checkForUpdates();
    vi.setSystemTime(Date.now() + 90_000);
    await openUpdates(engine);
    expect(await screen.findByText("Last checked 1 minute ago")).toBeVisible();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(await screen.findByText("Last checked 3 minutes ago")).toBeVisible();
  });

  it("has nothing to check in an empty Library", async () => {
    await sandbox.enableTargets("cursor");
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await showUpdates(user);
    expect(
      await screen.findByRole("heading", { name: "No Skills to check yet" })
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Check now" })).toBeDisabled();
  });

  it("says why it couldn't check a Skill until it can", async () => {
    await sandbox.installSkill(
      "acme/pdf-tools",
      { "stable/SKILL.md": pdfToolsFiles["SKILL.md"] },
      []
    );
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    let now = Date.now();
    const { click } = await openUpdates(
      sandbox.launchEngine(undefined, () => now)
    );
    await click("Check now");
    expect(
      await screen.findByRole("heading", { name: "Couldn’t check" })
    ).toBeVisible();
    expect(row("pdf-tools")).toHaveTextContent(/no folder at stable/);
    expect(screen.getByRole("button", { name: "Check now" })).toHaveClass(
      "primary-button"
    );
    expect(
      screen.queryByRole("heading", { name: "Everything is up to date" })
    ).toBeNull();
    sandbox.github.publish("acme/pdf-tools", {
      files: { "stable/SKILL.md": pdfToolsFiles["SKILL.md"] },
    });
    now += 60_000;
    vi.useFakeTimers({ toFake: ["Date"], now });
    window.dispatchEvent(new Event("focus"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Check now" })
      ).not.toHaveAttribute("aria-disabled")
    );
    await click("Check now");
    expect(
      await screen.findByRole("heading", { name: "Everything is up to date" })
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Couldn’t check" })
    ).toBeNull();
  });
});
