import { readdir } from "node:fs/promises";
import userEvent, { type UserEvent } from "@testing-library/user-event";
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
  openSkill,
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

function turnOnInCursor(...skillNames: string[]) {
  return sandbox
    .launchEngine()
    .turnOnSkills({ targetId: "cursor", skillNames });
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

const undoInCursor = "Undo turning on Skills in Cursor";

async function turnOnEverything(
  button = "Turn on 3 Skills",
  engine?: CoreEngine
) {
  const page = await openCursor(engine);
  await page.choose(/^Every Skill/);
  await page.click(button);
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

function findManage() {
  return screen.findByRole("switch", { name: "Manage Skills for Cursor" });
}

function ownVersions() {
  return screen.queryByRole("region", { name: /its own version/ });
}

// The filter says how many there are of each.
function findFilter(name: string) {
  return screen.findByRole("radio", { name });
}

describe("asking which Skills an AI tool should get", () => {
  it("starts with nothing chosen, then turns on every Skill in the Library", async () => {
    await installInClaude();
    const { click, choose } = await openCursor();
    expect(question()).toBeVisible();
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();

    await choose(/^Every Skill/);
    await click("Turn on 3 Skills");

    await expectToast("Turned on 3 Skills in Cursor.");
    expect(await findFilter("On 3")).toBeVisible();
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
    const slides = repositories.getByRole("checkbox", { name: /^studio/ });
    await user.click(repositories.getByRole("checkbox", { name: /^acme/ }));
    await user.click(slides);
    expect(
      screen.getByRole("button", { name: "Turn on 3 Skills" })
    ).toBeVisible();
    await user.click(slides);
    await click("Turn on 2 Skills");

    await expectToast("Turned on 2 Skills in Cursor.");
    expect(await findFilter("On 2")).toBeVisible();
    expect(await skillsInCursor()).toEqual(["alpha", "beta"]);
  });

  it("lists everything as off when the user wants to pick", async () => {
    await installInClaude();
    const { user, click, choose, unmount } = await openCursor();
    await choose(/^Only the Skills I pick/);
    await click("Continue");
    expect(await findFilter("Off 3")).toBeVisible();
    expect(await findFilter("On 0")).toBeDisabled();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    await openTool(user, "Claude Code");
    await openTool(user, "Cursor");
    expect(question()).toBeNull();

    // Still without any Skills, it asks again the next time Loadout opens.
    unmount();
    await openCursor();
    expect(question()).toBeVisible();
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
      turnOnSkills: () => Promise.reject(new Error("the disk is full")),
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
    await findFilter("On 3");
    const messages = observeAnnouncements();
    await click(undoInCursor);

    await vi.waitFor(() => expect(question()).toBeVisible());
    expect(await skillsInCursor()).toEqual([]);
    expect(messages).toContain("Turned off 3 Skills in Cursor.");
  });

  it("leaves alone what the user has turned on themselves since", async () => {
    await installInClaude();
    const { user, click } = await turnOnEverything();
    await findFilter("On 3");
    await click("acme/tools");
    const alpha = screen.getByRole("switch", { name: "alpha in Cursor" });
    for (const state of ["off", "on"] as const) {
      await user.click(alpha);
      await waitForSwitch("alpha in Cursor", state);
    }
    await click(undoInCursor);
    await findFilter("On 1");
    expect(await skillsInCursor()).toEqual(["alpha"]);
  });

  it("says which edited copies Undo leaves on", async () => {
    await installInClaude();
    const { click } = await turnOnEverything();
    await findFilter("On 3");
    await sandbox.seedTargetFolder("cursor", "alpha", { "local.md": "mine" });
    const messages = observeAnnouncements();
    await click(undoInCursor);
    await findFilter("On 1");
    await vi.waitFor(() =>
      expect(messages).toContain(
        "Turned off 2 Skills in Cursor. alpha is still on because it was edited there."
      )
    );
  });

  it("doesn't take the list away when the user turns off the last Skill", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("studio/slides", slidesFiles, ["cursor"]);
    const { user } = await openCursor();
    const toggle = screen.getByRole("switch", { name: "slides in Cursor" });
    await user.click(toggle);
    await waitForSwitch("slides in Cursor", "off");
    expect(question()).toBeNull();
    expect(toggle).toHaveFocus();

    // Nor when they come back to it later.
    await openTool(user, "All Skills");
    await openTool(user, "Cursor");
    expect(question()).toBeNull();
  });

  it("asks again once every copy was deleted outside Loadout", async () => {
    await installUnevenly();
    await removePath(sandbox.skillFolderIn("cursor", "notes"));
    const { click, choose } = await openCursor();
    expect(await findPlace("Cursor")).toHaveTextContent("0");
    expect(question()).toBeVisible();
    await choose(/^Every Skill/);
    await click("Turn on 4 Skills");
    await expectToast("Turned on 4 Skills in Cursor.");
    expect(await skillsInCursor()).toHaveLength(4);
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

it("says which AI tool each Undo is for", async () => {
  await installInClaude();
  await sandbox.enableTargets("codex");
  const { user, click, choose } = await turnOnEverything();
  await findFilter("On 3");
  await openTool(user, "OpenAI Codex");
  await choose(/^Every Skill/);
  await click("Turn on 3 Skills");
  const codex = "Undo turning on Skills in OpenAI Codex";
  await screen.findByRole("button", { name: codex });
  await findFilter("On 3");
  await click(undoInCursor);
  await openTool(user, "Cursor");
  await vi.waitFor(() => expect(question()).toBeVisible());
  expect(screen.getByRole("button", { name: codex })).toBeVisible();
});

describe("a copy edited outside Loadout", () => {
  it("is resolved from its row", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/tools", namedSkillFiles("alpha"), [
      "cursor",
    ]);
    const copy = await sandbox.seedTargetFolder("cursor", "alpha", {
      notes: "mine",
    });
    const { click } = await openCursor();
    const toggle = screen.getByRole("switch", { name: "alpha in Cursor" });
    expect(toggle).toBeChecked();
    expect(toggle).toHaveAccessibleDescription("Edited outside Loadout");
    await click("Resolve… alpha in Cursor");
    await click("Use the Library version");
    await expectToast(
      "Replaced alpha in Cursor with the version in your Library."
    );
    await vi.waitFor(() => expect(toggle).not.toHaveAccessibleDescription());
    expect(await filesIn(copy)).toEqual(namedSkillFiles("alpha"));
    expect(screen.getByRole("listitem", { name: "alpha" })).toContainElement(
      document.activeElement as HTMLElement
    );
  });
});

describe("turning on many Skills in one AI tool", () => {
  it("shows what each repository has on and turns on the rest of one", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    expect(await findFilter("On 1")).toBeVisible();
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

    await click(undoInCursor);
    await tools.findByRole("button", { name: "Turn on all 2 from acme/tools" });
    expect(await skillsInCursor()).toEqual(["notes"]);
  });

  it("lists only what is off, or only what is on", async () => {
    await installUnevenly();
    const { user } = await openCursor();
    const filter = within(screen.getByRole("radiogroup", { name: "Show" }));
    expect(filter.getAllByRole("radio")).toHaveLength(3);
    expect(filter.getByRole("radio", { name: "All 4" })).toBeChecked();
    const messages = observeAnnouncements();
    await user.click(filter.getByRole("radio", { name: "Off 3" }));
    expect(
      screen.getByRole("button", { name: "Turn on all 3 Skills" })
    ).toBeVisible();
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
    await user.click(filter.getByRole("radio", { name: "On 2" }));
    expect(shownSwitches()).toEqual(["alpha in Cursor", "notes in Cursor"]);
    // Those would turn on Skills this list leaves out.
    expect(screen.queryByRole("button", { name: /^Turn (it )?on/ })).toBeNull();

    await user.click(filter.getByRole("radio", { name: "All 4" }));
    expect(screen.getByRole("button", { name: "acme/tools" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
  });

  it("shows every Skill again once none are off, and keeps showing them", async () => {
    await installInClaude();
    await turnOnInCursor("alpha", "beta", "slides");
    await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), []);
    const { user, click } = await openCursor();
    await user.click(await findFilter("Off 1"));
    await user.click(screen.getByRole("switch", { name: "notes in Cursor" }));
    expect(await findFilter("Off 0")).toBeDisabled();
    expect(await findFilter("All 4")).toBeChecked();
    await click("studio/notes");
    await user.click(screen.getByRole("switch", { name: "notes in Cursor" }));
    await findFilter("Off 1");
    expect(await findFilter("All 4")).toBeChecked();
    expect(screen.getByRole("region", { name: "acme/tools" })).toBeVisible();
  });

  it("says when the filter hides what a search is for", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    await user.click(await findFilter("On 1"));
    await user.type(screen.getByRole("searchbox"), "alpha");
    expect(
      screen.getByRole("heading", { name: "No Skills match “alpha”" })
    ).toBeVisible();
    expect(
      screen.getByText("This only looked at Skills that are on.")
    ).toBeVisible();
    await click("Search every Skill");
    expect(await findSkillRow("alpha")).toBeVisible();
    expect(await findFilter("All 1")).toBeChecked();
    expect(screen.getByRole("searchbox")).toHaveFocus();
  });

  it("counts what a search finds behind the filter, even with some in the list", async () => {
    await installUnevenly();
    await turnOnInCursor("alpha");
    const { user } = await openCursor();
    await user.click(await findFilter("On 2"));
    await user.type(screen.getByRole("searchbox"), "acme");
    expect(shownSwitches()).toEqual(["alpha in Cursor"]);
    expect(await findFilter("On 1")).toBeChecked();
    await user.click(await findFilter("All 2"));
    expect(shownSwitches()).toEqual(["alpha in Cursor", "beta in Cursor"]);
    await user.clear(screen.getByRole("searchbox"));
    expect(await findFilter("All 4")).toBeChecked();
  });

  it("counts matches added outside Loadout too, which the filter hides", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("cursor", "note-taker", ownFiles);
    const { user } = await openCursor();
    await user.click(await findFilter("On 1"));
    await user.type(screen.getByRole("searchbox"), "note");
    expect(await findFilter("On 1")).toBeChecked();
    await user.click(await findFilter("All 2"));
    expect(
      screen.getByRole("listitem", {
        name: "note-taker, added outside Loadout",
      })
    ).toBeVisible();
  });

  it("starts each AI tool on all of its Skills", async () => {
    await installUnevenly();
    const { user } = await openCursor();
    await user.click(await findFilter("Off 3"));
    await openTool(user, "Claude Code");
    expect(await findFilter("All 4")).toBeChecked();
    await openTool(user, "Cursor");
    expect(await findFilter("All 4")).toBeChecked();
  });

  it("offers one button for everything when several repositories are off", async () => {
    await installUnevenly();
    const { click } = await openCursor();
    await click("Turn on the other 3 Skills");
    await expectToast("Turned on 3 Skills in Cursor.");
    expect(await findFilter("On 4")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Turn on/ })).toBeNull();
  });

  it("offers it for whatever was added since", async () => {
    await installInClaude();
    await turnOnInCursor("alpha", "beta", "slides");
    for (const name of ["notes", "forms"])
      await sandbox.installSkill(`studio/${name}`, namedSkillFiles(name), []);
    const { click } = await openCursor();
    await click("Turn on the other 2 Skills");
    await expectToast("Turned on 2 Skills in Cursor.");
    expect(await findFilter("On 5")).toBeVisible();
  });

  it("puts back copies deleted outside Loadout along with the rest", async () => {
    await installUnevenly();
    await turnOnInCursor("alpha");
    await removePath(sandbox.skillFolderIn("cursor", "notes"));
    const { click } = await openCursor();
    await click("Turn on the other 3 Skills");
    await expectToast("Turned on 3 Skills in Cursor.");
    expect(await findFilter("On 4")).toBeVisible();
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

  it("only turns on what a search leaves in the list", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    const search = screen.getByRole("searchbox");
    await user.type(search, "acme");
    // One repository has its own button.
    expect(
      screen.queryByRole("button", { name: /^Turn on .* Skills$/ })
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Turn on these 2 from acme/tools" })
    ).toBeVisible();
    await user.clear(search);
    await user.type(search, "alpha");
    await click("Turn it on from acme/tools");
    await expectToast("Turned on alpha in Cursor.");
    expect(await skillsInCursor()).toEqual(["alpha", "notes"]);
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

  it("doesn't mention another one when none are on", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("cursor", "beta", ownFiles);
    const { user } = await openCursor();
    const tools = within(screen.getByRole("region", { name: "acme/tools" }));
    expect(tools.getByText("None of 2 on")).toBeVisible();
    const search = screen.getByRole("searchbox");
    await user.type(search, "acme");
    expect(
      tools.getByRole("button", { name: "Turn on 1 from acme/tools" })
    ).toBeVisible();
    await user.clear(search);
    await user.click(
      tools.getByRole("button", { name: "Turn on 1 from acme/tools" })
    );
    await expectToast("Turned on alpha in Cursor.");
    expect(await tools.findByText("1 of 2 on")).toBeVisible();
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
    const { user, click } = await turnOnEverything("Turn on 1 Skill");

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
    expect(screen.queryByRole("button", { name: undoInCursor })).toBeNull();
  });

  it("stops asking about one that has left the Library", async () => {
    await installInClaude();
    await sandbox.seedTargetFolder("cursor", "beta", ownFiles);
    const engine = sandbox.launchEngine();
    const { user, click } = await turnOnEverything("Turn on 2 Skills", engine);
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
    expect(await findFilter("Off 1")).toBeVisible();
    expect(
      screen.queryByRole("region", { name: /its own version/ })
    ).toBeNull();
    expect(await filesIn(sandbox.skillFolderIn("cursor", "beta"))).toEqual(
      ownFiles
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
      const folder = await sandbox.seedTargetFolder("cursor", "beta", ownFiles);
      const seedAnother = () =>
        sandbox.seedTargetFolder("cursor", "beta", {
          ...ownFiles,
          "later.md": "another one",
        });
      const engine = sandbox.launchEngine();
      const { user, click } = await turnOnEverything("Turn on 2 Skills", {
        ...engine,
        async removeUnmanagedSkill(request) {
          const outcome = await engine.removeUnmanagedSkill(request);
          // It can be there before Loadout looks again.
          if (outcome.kind === "removed") await seedAnother();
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
      await sandbox.seedTargetFolder("cursor", "beta", ownFiles);
      const engine = sandbox.launchEngine();
      const looks: string[] = [];
      const { user } = await turnOnEverything("Turn on 2 Skills", {
        ...engine,
        async getLibraryOverview() {
          const overview = await engine.getLibraryOverview();
          if (!looks.length) return overview;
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
    await sandbox.seedTargetFolder("cursor", "beta", ownFiles);
    const { choose, click } = await openCursor();
    await choose(/^Every Skill/);
    await removePath(sandbox.skillFolderIn("cursor", "beta"));
    await click("Turn on 2 Skills");
    await expectToast("Turned on 2 Skills in Cursor.");
    expect(await findFilter("Off 1")).toBeVisible();
    expect(
      screen.queryByRole("region", { name: /its own version/ })
    ).toBeNull();
    expect(await skillsInCursor()).toEqual(["alpha", "slides"]);
  });

  it("answers for all of them at once and changes nothing when they're kept", async () => {
    await installInClaude();
    for (const name of ["alpha", "beta", "slides"])
      await sandbox.seedTargetFolder("cursor", name, ownFiles);
    // None of them can be turned on yet.
    const { click } = await turnOnEverything("Continue");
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
    for (const id of ["cursor", "codex"] as const)
      await sandbox.seedTargetFolder(id, "alpha", ownFiles);
    const { user, click, choose } = await turnOnEverything("Turn on 1 Skill");
    await screen.findByRole("region", { name: /^Cursor already had/ });
    await openTool(user, "OpenAI Codex");
    await choose(/^Every Skill/);
    await click("Turn on 1 Skill");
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
    const { user, click } = await turnOnEverything("Turn on 2 Skills");
    await user.click(await screen.findByRole("radio", { name: "Replace it" }));
    const edited = { ...ownFiles, "notes.md": "written since" };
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
      await sandbox.seedTargetFolder("cursor", "BETA", ownFiles);
      const { user, click } = await turnOnEverything("Turn on 2 Skills");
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
    await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), []);
    const { user, click } = await turnOnEverything();
    const notice = { name: /its own version of 1 Skill/ };
    expect(await screen.findByRole("region", notice)).toBeVisible();
    await findFilter("On 3");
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
    await turnOnEverything("Turn on 2 Skills", {
      ...engine,
      async turnOnSkills(request) {
        failing = true;
        return engine.turnOnSkills(request);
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

  it("only asks about one switch while the AI tool has its own", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("cursor", "slides", ownFiles);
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
    await sandbox.seedTargetFolder("cursor", "slides", ownFiles);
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
      name: "notes was edited in Cursor",
    });
    await click("Cancel");
    await openTool(user, "Cursor");
    expect(screen.queryByRole("alertdialog")).toBeNull();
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

async function agreeToTurnOff(user: UserEvent, count: string, name: string) {
  const dialog = await screen.findByRole("alertdialog", {
    name: `Turn off ${count} in ${name}?`,
  });
  expect(dialog).toHaveTextContent("Edited copies stay");
  await user.click(
    within(dialog).getByRole("button", { name: `Turn off ${count}` })
  );
}

describe("turning off many Skills in one AI tool", () => {
  it("counts only the ones it will turn off, which leaves out edited copies", async () => {
    await sandbox.enableTargets("cursor");
    for (const name of ["slides", "notes", "forms"])
      await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), [
        "cursor",
      ]);
    await sandbox.seedTargetFolder("cursor", "notes", { "local.md": "mine" });
    await sandbox.seedTargetFolder("cursor", "own", ownFiles);
    const { user, click } = await openCursor();
    expect(screen.queryByRole("button", { name: /^Turn off/ })).toBeNull();
    await user.click(await findFilter("On 3"));
    await click("Turn off 2 Skills…");
    await agreeToTurnOff(user, "2 Skills", "Cursor");
    await expectToast("Turned off 2 Skills in Cursor.");
    expect(await skillsInCursor()).toEqual(["notes", "own"]);
    // Nothing is left that a switch can't do.
    expect(await findFilter("On 1")).toBeChecked();
    expect(await findPlace("Cursor")).toHaveTextContent("1");
    expect(screen.queryByRole("button", { name: /^Turn off/ })).toBeNull();
  });

  it("turns off one repository, or everything", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    await openTool(user, "Claude Code");
    await user.click(await findFilter("On 4"));
    expect(
      screen.getByRole("button", { name: "Turn off all 4 Skills…" })
    ).toBeVisible();
    await click("Turn off all 2… from acme/tools");
    await agreeToTurnOff(user, "2 Skills", "Claude Code");
    await expectToast("Turned off 2 Skills in Claude Code.");
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["notes", "slides"]);
  });

  it("only turns off what a search leaves in the list", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    await openTool(user, "Claude Code");
    await user.click(await findFilter("On 4"));
    await user.type(screen.getByRole("searchbox"), "studio");
    await click("Turn off these 2 Skills…");
    await agreeToTurnOff(user, "2 Skills", "Claude Code");
    await expectToast("Turned off 2 Skills in Claude Code.");
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["alpha", "beta"]);
  });

  it("says which copy stayed because it was edited after the question", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    await openTool(user, "Claude Code");
    await user.click(await findFilter("On 4"));
    await click("Turn off all 2… from acme/tools");
    await sandbox.seedTargetFolder("claude-code", "beta", { "a.md": "mine" });
    await agreeToTurnOff(user, "2 Skills", "Claude Code");
    await expectToast(
      "Turned off alpha in Claude Code. beta is still on because it was edited there."
    );
    expect(await findFilter("On 3")).toBeVisible();
  });
});

it("ignores a switch while another change is saving", async () => {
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
  pending.release();
  await waitForSwitch("notes in Cursor", "off");
  expect(toggle).toHaveFocus();
});
