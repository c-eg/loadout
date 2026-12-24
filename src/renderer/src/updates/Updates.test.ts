import { readdir } from "node:fs/promises";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, waitFor, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreEngine, LibraryOverview } from "../../../core/api";
import {
  delayBranchResponse,
  useCoreSandbox,
  type SandboxTargetId,
} from "../../../core/testing/core-sandbox";
import { filesIn, removePath } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
  skillMarkdown,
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

const sandbox = useCoreSandbox();
const revisedFiles = (name: string) => ({
  "SKILL.md": skillMarkdown(`name: ${name}\ndescription: Revised ${name}.`),
});

afterEach(() => {
  vi.useRealTimers();
});

async function openUpdates(engine: CoreEngine = sandbox.launchEngine()) {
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
async function installOutdated(names: string[], targetIds: SandboxTargetId[]) {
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

// On in three AI tools, edited in two of them, with a new version waiting.
async function installWithEdits(others: string[] = []) {
  await sandbox.enableTargets("claude-code", "cursor", "codex");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
    "claude-code",
    "cursor",
    "codex",
  ]);
  sandbox.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  const edited = await sandbox.modifyBothCopies("pdf-tools");
  return { engine: await installOutdated(others, []), ...edited };
}

// Coming back to the window reads the Library again.
function watchReads(engine: CoreEngine) {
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

// The update finds edits made since the page was read. The user is on another
// screen by then, so its question waits for them.
async function askWhileAway(
  engine: CoreEngine,
  button: string,
  edit: () => Promise<unknown>
) {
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

function stuckBecause(reason: string) {
  return `Loadout couldn't bring a, b, c, d, and 2 more up to date in Cursor: ${reason}`;
}

function codexFiles() {
  return filesIn(sandbox.skillFolderIn("codex", "pdf-tools"));
}

function row(name: string) {
  return screen.getByRole("listitem", { name });
}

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
    const all = screen.getByRole("button", { name: "Update all 2" });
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
    const { engine, cursor, claude } = await installWithEdits([
      "slides",
      "notes",
    ]);
    const { user, click } = await openUpdates(engine);
    expect(
      within(row("pdf-tools")).getByText("Edited in Claude Code and Cursor")
    ).toBeVisible();
    expect(within(row("slides")).queryByText(/^Edited/)).toBeNull();
    const all = screen.getByRole("button", { name: "Update all 3…" });
    await user.click(all);
    const title = { name: "1 Skill was edited outside Loadout" };
    expect(
      await screen.findByRole("alertdialog", title)
    ).toHaveAccessibleDescription(
      "pdf-tools in Claude Code and Cursor Updating all 3 deletes those edits for good."
    );
    await click("Cancel");
    expect(all).toHaveFocus();
    await user.click(all);
    await click("Update the other 2");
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
    const { engine, cursor, claude } = await installWithEdits(["slides"]);
    const { click } = await openUpdates(engine);
    await click("Update all 2…");
    expect(
      await screen.findByRole("button", { name: "Update the other one" })
    ).toBeVisible();
    await click("Update all 2");
    await expectToast("Updated 2 Skills.");
    for (const files of [codexFiles(), filesIn(claude), filesIn(cursor)])
      expect(await files).toEqual(revisedPdfToolsFiles);
    expect(
      await screen.findByRole("heading", { name: "Everything is up to date" })
    ).toBeVisible();
  });

  it("has no others to offer when every Skill has edits", async () => {
    await sandbox.enableTargets("cursor");
    const engine = await installOutdated(["alpha", "beta"], ["cursor"]);
    for (const name of ["alpha", "beta"])
      await sandbox.seedTargetFolder("cursor", name, { notes: "mine" });
    const { click } = await openUpdates(engine);
    await click("Update all 2…");
    const dialog = within(
      await screen.findByRole("alertdialog", {
        name: "2 Skills were edited outside Loadout",
      })
    );
    expect(
      dialog.getAllByRole("button").map(({ textContent }) => textContent.trim())
    ).toEqual(["Cancel", "Update all 2"]);
  });

  it("offers one without its edits as one of the others, once they are undone", async () => {
    await sandbox.enableTargets("cursor");
    const { user, click, comeBack } = await askWhileAway(
      await installOutdated(["alpha", "beta"], ["cursor"]),
      "Update all 2",
      async () => {
        for (const name of ["alpha", "beta"])
          await sandbox.seedTargetFolder("cursor", name, { notes: "mine" });
      }
    );
    await removePath(join(sandbox.skillFolderIn("cursor", "alpha"), "notes"));
    await comeBack();
    await user.click(tab("Library"));
    await click("Update the other one");
    await expectToast("Updated alpha.");
    expect(
      await filesIn(sandbox.skillFolderIn("cursor", "beta"))
    ).toMatchObject({ notes: "mine" });
  });

  it("asks about edits to another Skill that were made while it waited", async () => {
    await sandbox.enableTargets("cursor");
    const { user, click, comeBack } = await askWhileAway(
      await installOutdated(["alpha", "beta"], ["cursor"]),
      "Update all 2",
      () => sandbox.seedTargetFolder("cursor", "alpha", { notes: "mine" })
    );
    const beta = await sandbox.seedTargetFolder("cursor", "beta", {
      notes: "also mine",
    });
    await comeBack();
    await user.click(tab("Library"));
    await click("Update all 2");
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
      "Update all 2",
      () => sandbox.seedTargetFolder("cursor", "alpha", { notes: "mine" })
    );
    await removePath(join(sandbox.skillFolderIn("cursor", "alpha"), "notes"));
    await comeBack();
    await waitFor(() => expect(screen.queryByText(/^Edited in/)).toBeNull());
    await user.click(tab("Library"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(
      await screen.findByRole("button", { name: "Update all 2" })
    ).toBeVisible();
  });

  it("asks what to do with edits when that Skill is updated", async () => {
    const { engine, cursor, claude } = await installWithEdits();
    const { user, click } = await openUpdates(engine);
    const update = screen.getByRole("button", { name: "Update… pdf-tools" });
    expect(within(row("pdf-tools")).getAllByRole("button")).toEqual([update]);
    await user.click(update);
    const title = { name: "pdf-tools was edited in Claude Code and Cursor" };
    expect(
      await screen.findByRole("alertdialog", title)
    ).toHaveAccessibleDescription(
      "Keep the edits and Claude Code and Cursor go on using them. Loadout stops managing those copies. Or use the new version, which deletes the edits for good."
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
    await click("Keep the edits");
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
    const title = { name: "1 Skill was edited outside Loadout" };
    expect(
      await screen.findByRole("alertdialog", title)
    ).toHaveAccessibleDescription(
      "alpha in Cursor Updating all 2 deletes those edits for good."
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

  it.each([
    {
      what: "the rest of an old copy is, if something was still using it",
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
      what: "copies stay out of date, and why",
      notes: {
        outdated: [
          {
            skillNames: ["alpha", "beta"],
            target: { id: "cursor", name: "Cursor" },
            reason: "EACCES: permission denied",
          },
        ],
      } satisfies Partial<LibraryOverview>,
      message:
        "Loadout couldn't bring alpha and beta up to date in Cursor: EACCES: permission denied",
    },
    {
      what: "a save was lost",
      notes: { warnings: ["Something was saved to notes.md. It is lost."] },
      message: "Something was saved to notes.md. It is lost.",
    },
  ])(
    "says once where $what, for as long as it's true",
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

  it("says it again if there is another reason, or another save is lost the same way", async () => {
    await sandbox.enableTargets("cursor");
    const real = await installOutdated(["alpha"], ["cursor"]);
    const lost = "Something was saved to notes.md. It is lost.";
    const many = ["a", "b", "c", "d", "e", "f"];
    const stuck = (reason: string) => ({
      outdated: [
        {
          skillNames: many,
          target: { id: "cursor" as const, name: "Cursor" },
          reason,
        },
      ],
    });
    let now: Partial<LibraryOverview> = {
      ...stuck("the drive is full"),
      warnings: [lost],
    };
    const { engine, comeBack } = watchReads({
      ...real,
      getLibraryOverview: async () => ({
        ...(await real.getLibraryOverview()),
        ...now,
      }),
    });
    const { click } = await openUpdates(engine);
    await expectToast(stuckBecause("the drive is full"));
    await click(`Dismiss notification: ${lost}`);
    expect(screen.queryByText(lost)).toBeNull();
    now = { ...stuck("it is locked"), warnings: [lost, lost] };
    await comeBack();
    await expectToast(stuckBecause("it is locked"));
    expect(screen.queryByText(stuckBecause("the drive is full"))).toBeNull();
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
      await screen.findByRole("heading", { name: "Nothing needs a decision" })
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
      await screen.findByRole("heading", { name: "Nothing needs a decision" })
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
