import { mkdir, readdir } from "node:fs/promises";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import type { CoreEngine } from "../../../core/api";
import {
  useCoreSandbox,
  type SandboxTargetId,
} from "../../../core/testing/core-sandbox";
import { filesIn, removePath } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  collectionFiles,
  namedSkillFiles,
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import {
  expectToast,
  findPlace,
  findSkillRow,
  openTool,
  tab,
  waitForSwitch,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();
const ownFiles = { "SKILL.md": "my own Skill" };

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

async function openCursor(engine: CoreEngine = sandbox.launchEngine()) {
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

async function turnOnEverything(engine?: CoreEngine) {
  const page = await openCursor(engine);
  await page.choose(/^Every Skill/);
  await page.click("Turn on 3 Skills");
  return page;
}

async function turnOnEvery(engine: CoreEngine) {
  const page = await openCursor(engine);
  await page.choose(/^Every Skill/);
  await page.click("Turn on 2 Skills");
  await screen.findByRole("region", { name: /^Cursor already had/ });
  return page;
}

function shownSwitches() {
  return screen
    .getAllByRole("switch")
    .map((toggle) => toggle.getAttribute("aria-label"));
}

function skillsInCursor() {
  return readdir(sandbox.skillsFolderOf("cursor")).then(
    (names) => names.toSorted(),
    () => []
  );
}

function question() {
  return screen.queryByRole("heading", {
    name: "Which Skills should Cursor get?",
  });
}

describe("asking which Skills an AI tool should get", () => {
  it("starts with nothing chosen, then turns on every Skill in the Library", async () => {
    await installInClaude();
    const { click, choose } = await openCursor();
    expect(question()).toBeVisible();
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(screen.getByText("Choose one to continue.")).toBeVisible();

    await choose(/^Every Skill/);
    await click("Turn on 3 Skills");

    await expectToast("Turned on 3 Skills in Cursor.");
    expect(await screen.findByText("All 3 Skills on.")).toBeVisible();
    expect(screen.getByText("New Skills turn on here too.")).toBeVisible();
    expect(await skillsInCursor()).toEqual(["alpha", "beta", "slides"]);
    expect(await findPlace("Cursor")).toHaveTextContent("3");
  });

  it("turns on everything from the chosen repositories", async () => {
    await installInClaude();
    const { user, click, choose } = await openCursor();
    await choose(/^Everything from some repositories/);
    const repositories = within(
      screen.getByRole("group", { name: "Repositories" })
    );
    expect(repositories.queryByRole("checkbox", { checked: true })).toBeNull();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(screen.getByText("Tick at least one repository.")).toBeVisible();
    const slides = repositories.getByRole("checkbox", { name: /^studio/ });
    await user.click(repositories.getByRole("checkbox", { name: /^acme/ }));
    await user.click(slides);
    expect(
      screen.getByRole("button", { name: "Turn on 3 Skills" })
    ).toBeVisible();
    await user.click(slides);
    await click("Turn on 2 Skills");

    await expectToast("Turned on 2 Skills in Cursor.");
    expect(
      await screen.findByText("New Skills from acme/tools turn on here too.")
    ).toBeVisible();
    expect(await skillsInCursor()).toEqual(["alpha", "beta"]);
  });

  it("only saves the answer when the user wants to pick", async () => {
    await installInClaude();
    const { click, choose } = await openCursor();
    await choose(/^Only the Skills I pick/);
    const messages = observeAnnouncements();
    await click("Continue");

    expect(
      await screen.findByText("New Skills stay off until you turn them on.")
    ).toBeVisible();
    expect(screen.getByText("None of your 3 Skills are on yet.")).toBeVisible();
    await vi.waitFor(() =>
      expect(messages).toEqual(["Saved your choice for Cursor."])
    );
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("keeps a saved answer when it is changed, and never turns a Skill off", async () => {
    await installInClaude();
    await sandbox
      .launchEngine()
      .chooseTargetSkills("cursor", { kind: "every" });
    await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), []);
    const { user, click, choose } = await openCursor();
    expect(screen.getByText(/^3 of 4 Skills on\./)).toBeVisible();

    const change = "Change which Skills this AI tool gets";
    await click(change);
    expect(question()).toHaveFocus();
    expect(screen.getByRole("radio", { name: /^Every Skill/ })).toBeChecked();
    expect(
      screen.getByRole("button", { name: "Turn on 1 Skill" })
    ).toBeVisible();
    await click("Cancel");
    expect(question()).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();

    await click(change);
    await choose(/^Everything from some repositories/);
    await user.click(screen.getByRole("checkbox", { name: /^acme/ }));
    await click("Save");
    expect(
      await screen.findByText("New Skills from acme/tools turn on here too.")
    ).toBeVisible();
    expect(await skillsInCursor()).toEqual(["alpha", "beta", "slides"]);
  });

  it("counts Skills that arrive while the question is open", async () => {
    await installInClaude();
    const { choose, click } = await openCursor();
    await choose(/^Every Skill/);
    await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), []);
    await fireEvent.focus(window);
    await click("Turn on 4 Skills");
    await expectToast("Turned on 4 Skills in Cursor.");
    expect(await skillsInCursor()).toHaveLength(4);
  });

  it("explains a failure and keeps asking", async () => {
    await installInClaude();
    const { choose, click } = await openCursor({
      ...sandbox.launchEngine(),
      chooseTargetSkills: () => Promise.reject(new Error("the disk is full")),
    });
    await choose(/^Every Skill/);
    await click("Turn on 3 Skills");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't turn on Skills in Cursor: the disk is full"
    );
    expect(question()).toBeVisible();
    expect(await skillsInCursor()).toEqual([]);
  });

  it("takes back everything it just turned on, then asks again", async () => {
    await installInClaude();
    const { choose, click } = await openCursor();
    await choose(/^Every Skill/);
    await click("Turn on 3 Skills");
    await screen.findByText("All 3 Skills on.");
    const messages = observeAnnouncements();
    await click("Undo");

    await vi.waitFor(() => expect(question()).toBeVisible());
    expect(await skillsInCursor()).toEqual([]);
    expect(messages).toContain("Turned off 3 Skills in Cursor.");
    const [cursor] = (await sandbox.launchEngine().listTargets()).filter(
      ({ id }) => id === "cursor"
    );
    expect(cursor!.skillChoice).toBeUndefined();
  });

  it("offers no way back to before a newer answer", async () => {
    await installInClaude();
    const { click, choose } = await turnOnEverything();
    await expectToast("Turned on 3 Skills in Cursor.");
    await click("Change which Skills this AI tool gets");
    await choose(/^Only the Skills I pick/);
    await click("Save");
    await screen.findByText("New Skills stay off until you turn them on.");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("leaves alone what the user has turned on themselves since", async () => {
    await installInClaude();
    const { user, click } = await turnOnEverything();
    await screen.findByText("All 3 Skills on.");
    await click("acme/tools");
    const alpha = screen.getByRole("switch", { name: "alpha in Cursor" });
    for (const state of ["off", "on"] as const) {
      await user.click(alpha);
      await waitForSwitch("alpha in Cursor", state);
    }
    await click("Undo");
    await screen.findByText(/^1 of 3 Skills on\./);
    expect(await skillsInCursor()).toEqual(["alpha"]);
  });

  it("says which edited copies Undo leaves on", async () => {
    await installInClaude();
    const { click } = await turnOnEverything();
    await screen.findByText("All 3 Skills on.");
    await sandbox.seedTargetFolder("cursor", "alpha", { "local.md": "mine" });
    const messages = observeAnnouncements();
    await click("Undo");
    await screen.findByText(/^1 of 3 Skills on\./);
    await vi.waitFor(() =>
      expect(messages).toContain(
        "Turned off 2 Skills in Cursor. alpha is still on because it was edited there."
      )
    );
  });

  it("doesn't take the list away when the user turns off the last Skill", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("studio/slides", slidesFiles, ["cursor"]);
    const { user, click } = await openCursor();
    const toggle = screen.getByRole("switch", { name: "slides in Cursor" });
    await user.click(toggle);
    await waitForSwitch("slides in Cursor", "off");
    expect(question()).toBeNull();
    expect(toggle).toHaveFocus();

    await user.click(tab("Settings"));
    await click("Choose Skills for Cursor");
    expect(question()).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("doesn't ask while the Library is empty", async () => {
    await sandbox.enableTargets("cursor");
    await openCursor();
    expect(question()).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Your Library is empty" })
    ).toBeVisible();
  });
});

describe("turning on many Skills in one AI tool", () => {
  it("shows what each repository has on and turns on the rest of one", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    expect(screen.getByText(/^1 of 4 Skills on\./)).toBeVisible();
    // Three repositories start closed, as an overview.
    expect(screen.queryByRole("listitem", { name: "alpha" })).toBeNull();
    const tools = within(screen.getByRole("region", { name: "acme/tools" }));
    expect(
      within(screen.getByRole("region", { name: "studio/notes" })).getByText(
        "All 1 on"
      )
    ).toBeVisible();

    await user.click(
      tools.getByRole("button", { name: "Turn on all 2 from acme/tools" })
    );

    await expectToast("Turned on 2 Skills in Cursor.");
    expect(await tools.findByText("All 2 on")).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(await skillsInCursor()).toEqual(["alpha", "beta", "notes"]);

    await click("Undo");
    await tools.findByRole("button", { name: "Turn on all 2 from acme/tools" });
    expect(await skillsInCursor()).toEqual(["notes"]);
  });

  it("lists what is off and puts the rest back on demand", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    const messages = observeAnnouncements();
    await click("Show the 3 that are off");
    expect(shownSwitches()).toEqual([
      "alpha in Cursor",
      "beta in Cursor",
      "slides in Cursor",
    ]);
    await vi.waitFor(() => expect(messages).toEqual(["3 Skills shown."]));

    await user.click(screen.getByRole("switch", { name: "alpha in Cursor" }));
    await vi.waitFor(() =>
      expect(shownSwitches()).toEqual(["beta in Cursor", "slides in Cursor"])
    );
    // Its row went away, so the next one takes over.
    expect(
      within(await findSkillRow("beta")).getByRole("button", { name: "beta" })
    ).toHaveFocus();
    await click("Show every Skill");
    expect(screen.getByRole("button", { name: "acme/tools" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
  });

  it("shows every Skill again once none are off, and keeps showing them", async () => {
    await installInClaude();
    await sandbox
      .launchEngine()
      .chooseTargetSkills("cursor", { kind: "every" });
    await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), []);
    const { user, click } = await openCursor();
    await click("Show the one that’s off");
    await user.click(screen.getByRole("switch", { name: "notes in Cursor" }));
    expect(await screen.findByText("All 4 Skills on.")).toBeVisible();
    await click("studio/notes");
    await user.click(screen.getByRole("switch", { name: "notes in Cursor" }));
    await screen.findByText(/^3 of 4 Skills on\./);
    expect(screen.getByRole("region", { name: "acme/tools" })).toBeVisible();
  });

  it("offers one button for everything when several repositories are off", async () => {
    await installUnevenly();
    const { click } = await openCursor();
    await click("Turn on the other 3 Skills");
    await expectToast("Turned on 3 Skills in Cursor.");
    expect(await screen.findByText("All 4 Skills on.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Turn on/ })).toBeNull();
  });

  it("offers it for whatever a saved answer doesn't have on yet", async () => {
    await installInClaude();
    await sandbox
      .launchEngine()
      .chooseTargetSkills("cursor", { kind: "every" });
    for (const name of ["notes", "forms"])
      await sandbox.installSkill(`studio/${name}`, namedSkillFiles(name), []);
    const { click } = await openCursor();
    await click("Turn on the other 2 Skills");
    await expectToast("Turned on 2 Skills in Cursor.");
    expect(await screen.findByText("All 5 Skills on.")).toBeVisible();
  });

  it("puts back copies deleted outside Loadout along with the rest", async () => {
    await installUnevenly();
    await removePath(sandbox.skillFolderIn("cursor", "notes"));
    const { click } = await openCursor();
    await click("Turn on all 4 Skills");
    await expectToast("Turned on 4 Skills in Cursor.");
    expect(await screen.findByText("All 4 Skills on.")).toBeVisible();
    expect(await skillsInCursor()).toEqual([
      "alpha",
      "beta",
      "notes",
      "slides",
    ]);
  });

  it("lets the user close a repository while searching, without closing it for good", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    await click("acme/tools");
    const search = screen.getByRole("searchbox");
    await user.type(search, "alpha");
    const heading = screen.getByRole("button", { name: "acme/tools" });
    await user.click(heading);
    expect(heading).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listitem", { name: "alpha" })).toBeNull();
    await user.clear(search);
    expect(await findSkillRow("alpha")).toBeVisible();
  });

  it("doesn't offer to turn on what a search is hiding", async () => {
    await installUnevenly();
    const { user } = await openCursor();
    await user.type(screen.getByRole("searchbox"), "alpha");
    expect(await findSkillRow("alpha")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Turn on/ })).toBeNull();
  });

  it("explains a failure and keeps the button", async () => {
    await installUnevenly();
    const { user } = await openCursor({
      ...sandbox.launchEngine(),
      turnOnSkills: () => Promise.reject(new Error("the disk is full")),
    });
    const action = screen.getByRole("button", {
      name: "Turn on all 2 from acme/tools",
    });
    await user.click(action);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't turn on Skills in Cursor: the disk is full"
    );
    expect(action).toHaveFocus();
  });

  it("ignores a second press while the first is still working", async () => {
    await installUnevenly();
    const engine = sandbox.launchEngine();
    const held = gate();
    const turnOnSkills = vi.fn<CoreEngine["turnOnSkills"]>(async (request) => {
      await held.waiting;
      return engine.turnOnSkills(request);
    });
    const { user } = await openCursor({ ...engine, turnOnSkills });
    const action = screen.getByRole("button", {
      name: "Turn on all 2 from acme/tools",
    });
    await user.click(action);
    expect(action).toHaveAttribute("aria-disabled", "true");
    await user.click(action);
    held.release();
    await expectToast("Turned on 2 Skills in Cursor.");
    expect(turnOnSkills).toHaveBeenCalledTimes(1);
  });

  it("shows a Skill added to another AI tool as off", async () => {
    await installUnevenly();
    await sandbox.installSkill("acme/pdf", pdfToolsFiles, ["claude-code"]);
    const { user } = await openCursor();
    await user.click(screen.getByRole("button", { name: "acme/pdf" }));
    expect(
      screen.getByRole("switch", { name: "pdf-tools in Cursor" })
    ).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Turn it on from acme/pdf" })
    ).toBeVisible();
  });

  it("says when another AI tool's copies already work here", async () => {
    await sandbox.enableTargets("cursor", "codex");
    await sandbox.installSkill("acme/pdf", pdfToolsFiles, ["codex"]);
    await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), [
      "cursor",
    ]);
    const { user } = await openCursor();
    expect(
      screen.getByText(
        "Cursor can also use the Skills you turn on for OpenAI Codex."
      )
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "acme/pdf" }));
    expect(
      screen.getByRole("switch", { name: "pdf-tools in Cursor" })
    ).toHaveAccessibleDescription("Available through OpenAI Codex");

    await openTool(user, "OpenAI Codex");
    expect(screen.getByText("Cursor can use these too.")).toBeVisible();
  });
});

describe("when the AI tool already has its own version of a Skill", () => {
  it("turns on the rest, then asks about each one", async () => {
    await installInClaude();
    await sandbox.seedTargetFolder("cursor", "beta", ownFiles);
    await sandbox.seedTargetFolder("cursor", "slides", ownFiles);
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
      ownFiles
    );
    // Replacing deleted files, so there is nothing to undo.
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("answers for all of them at once and changes nothing when they're kept", async () => {
    await installInClaude();
    for (const name of ["alpha", "beta", "slides"])
      await sandbox.seedTargetFolder("cursor", name, ownFiles);
    const { click } = await turnOnEverything();
    await click("Keep all");
    expect(screen.getByText("Nothing will change.")).toBeVisible();
    await click("Done");
    expect(
      screen.queryByRole("region", { name: /its own version/ })
    ).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    for (const name of ["alpha", "beta", "slides"])
      expect(await filesIn(sandbox.skillFolderIn("cursor", name))).toEqual(
        ownFiles
      );
  });

  it("never carries an answer over to another AI tool", async () => {
    await sandbox.enableTargets("cursor", "codex");
    await installCollection("acme/tools", ["alpha", "beta"], []);
    const engine = sandbox.launchEngine();
    for (const id of ["cursor", "codex"] as const)
      await sandbox.seedTargetFolder(id, "alpha", ownFiles);
    const { user, click, choose } = await turnOnEvery(engine);
    await openTool(user, "OpenAI Codex");
    await choose(/^Every Skill/);
    await click("Turn on 2 Skills");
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
    await sandbox.seedTargetFolder("cursor", "beta", ownFiles);
    const { user, click } = await turnOnEverything();
    await user.click(await screen.findByRole("radio", { name: "Replace it" }));
    const edited = { ...ownFiles, "notes.md": "written since" };
    await sandbox.seedTargetFolder("cursor", "beta", edited);
    await click("Replace 1 folder");
    await expectToast(
      "Cursor’s own beta changed since you chose, so Loadout left it alone. Choose again."
    );
    await vi.waitFor(() =>
      expect(screen.queryByRole("radio", { checked: true })).toBeNull()
    );
    expect(await filesIn(sandbox.skillFolderIn("cursor", "beta"))).toEqual(
      edited
    );
  });

  it.skipIf(process.platform === "linux")(
    "asks about a folder whose name differs only in letter case",
    async () => {
      await installInClaude();
      await sandbox.seedTargetFolder("cursor", "BETA", ownFiles);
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
    await sandbox.seedTargetFolder("cursor", "beta", ownFiles);
    await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), [
      "cursor",
    ]);
    const { user, click } = await openCursor();
    await click("More for Cursor");
    await user.click(
      screen.getByRole("menuitem", { name: "Turn on every Skill" })
    );
    const notice = { name: /its own version of 1 Skill/ };
    expect(await screen.findByRole("region", notice)).toBeVisible();
    await screen.findByText(/^3 of 4 Skills on\./);
    await openTool(user, "Claude Code");
    expect(screen.queryByRole("region", notice)).toBeNull();
    await click("Turn it on from studio/notes");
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
    await sandbox.seedTargetFolder("cursor", "beta", ownFiles);
    const engine = sandbox.launchEngine();
    let failing = false;
    await turnOnEverything({
      ...engine,
      async chooseTargetSkills(...args) {
        failing = true;
        return engine.chooseTargetSkills(...args);
      },
      async getLibraryOverview() {
        if (!failing) return engine.getLibraryOverview();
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

  it("asks before one switch replaces it, starting on the safe answer", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("cursor", "slides", ownFiles);
    const { user } = await openCursor();
    await user.click(screen.getByRole("button", { name: "studio/slides" }));
    const toggle = screen.getByRole("switch", { name: "slides in Cursor" });
    expect(toggle).toHaveAccessibleDescription("Cursor has its own");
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

describe("the menu for an AI tool", () => {
  it("opens from the keyboard, wraps, and closes on Escape or a click elsewhere", async () => {
    await installUnevenly();
    const { user } = await openCursor();
    const more = screen.getByRole("button", { name: "More for Cursor" });
    more.focus();
    await user.keyboard("{Enter}");
    const menu = screen.getByRole("menu", { name: "Actions for Cursor" });
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent.trim())).toEqual([
      "Open folder",
      "Turn on every Skill",
      "Turn off every Skill…",
      "Stop managing Cursor…",
    ]);
    const [first, second] = items;
    const last = items.at(-1);
    await vi.waitFor(() => expect(first).toHaveFocus());
    for (const [key, item] of [
      ["ArrowDown", second],
      ["End", last],
      ["ArrowDown", first],
      ["ArrowUp", last],
      ["Home", first],
    ] as const) {
      await user.keyboard(`{${key}}`);
      expect(item).toHaveFocus();
    }
    await user.keyboard("{Escape}");
    expect(menu).not.toBeVisible();
    expect(more).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    await vi.waitFor(() => expect(last).toHaveFocus());
    await user.tab({ shift: true });
    expect(more).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(more).toHaveAttribute("aria-expanded", "false");
    await user.click(more);
    await user.click(screen.getByRole("heading", { level: 1 }));
    expect(menu).not.toBeVisible();
    await vi.waitFor(() => expect(more).toHaveFocus());
  });

  it("opens the folder Loadout copies Skills into", async () => {
    await sandbox.enableTargets("cursor");
    const folder = sandbox.skillsFolderOf("cursor");
    const { click } = await openCursor();
    await click("More for Cursor");
    const open = { name: "Open folder" };
    expect(screen.getByRole("menuitem", open)).toHaveAccessibleDescription(
      folder
    );
    await userEvent.click(screen.getByRole("menuitem", open));
    await expectToast(
      "Loadout couldn't open the Cursor Skills Folder: The folder doesn't exist yet."
    );
    expect(sandbox.openedFolders).toEqual([]);
    await mkdir(folder, { recursive: true });
    await click("More for Cursor");
    await userEvent.click(screen.getByRole("menuitem", open));
    await vi.waitFor(() => expect(sandbox.openedFolders).toEqual([folder]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("turns off every Skill once the user confirms, leaving edited copies", async () => {
    await sandbox.enableTargets("cursor");
    for (const name of ["slides", "notes"])
      await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), [
        "cursor",
      ]);
    await sandbox.seedTargetFolder("cursor", "notes", { "local.md": "mine" });
    await sandbox.seedTargetFolder("cursor", "own", ownFiles);
    const { user, click } = await openCursor();
    await click("More for Cursor");
    await user.click(
      screen.getByRole("menuitem", { name: "Turn off every Skill…" })
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Turn off every Skill in Cursor?",
    });
    expect(dialog).toHaveTextContent("Loadout deletes the 2 Skills it put in");
    await user.click(
      within(dialog).getByRole("button", { name: "Turn off every Skill" })
    );
    await expectToast(
      "Turned off 1 Skill in Cursor. notes was edited there, so Loadout left it in place."
    );
    expect(await skillsInCursor()).toEqual(["notes", "own"]);
    const cursor = await findPlace("Cursor");
    await vi.waitFor(() => expect(cursor).toHaveTextContent("1"));
  });

  it("turns on every Skill, including ones the tool has its own version of", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("cursor", "beta", ownFiles);
    const { user, click } = await openCursor();
    await click("More for Cursor");
    await user.click(
      screen.getByRole("menuitem", { name: "Turn on every Skill" })
    );
    await expectToast("Turned on 2 Skills in Cursor.");
    expect(
      await screen.findByRole("region", { name: /its own version of 1 Skill/ })
    ).toBeVisible();
  });

  it("stops managing the AI tool and returns to every Skill", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    await click("More for Cursor");
    await user.click(
      screen.getByRole("menuitem", { name: "Stop managing Cursor…" })
    );
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Stop managing Cursor?",
        })
      ).getByRole("button", { name: /^Leave it in Cursor/ })
    );
    await vi.waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "All Skills"
      )
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(screen.queryByRole("button", { name: /^Cursor/ })).toBeNull();
    expect(await skillsInCursor()).toEqual(["notes"]);
  });

  it("stays closed while another change is saving", async () => {
    await installUnevenly();
    const engine = sandbox.launchEngine();
    const pending = gate();
    const { user } = await openCursor({
      ...engine,
      async setSkillActiveInTarget(change) {
        await pending.waiting;
        return engine.setSkillActiveInTarget(change);
      },
    });
    await user.click(screen.getByRole("button", { name: "studio/notes" }));
    const toggle = screen.getByRole("switch", { name: "notes in Cursor" });
    await user.click(toggle);
    expect(toggle).toBeEnabled();
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    expect(toggle).toHaveFocus();
    await user.keyboard(" ");
    expect(toggle).toBeChecked();
    const more = screen.getByRole("button", { name: "More for Cursor" });
    expect(more).toHaveAttribute("aria-disabled", "true");
    await user.click(more);
    expect(screen.queryByRole("menu")).toBeNull();
    pending.release();
    await waitForSwitch("notes in Cursor", "off");
    expect(more).toHaveFocus();
  });
});
