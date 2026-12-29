import { screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import type { CoreEngine } from "../../../core/api";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { removePath } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import {
  expectToast,
  findSkillRow,
  openTool,
} from "../testing/loadout-queries";
import { chooseFilter, findFilter, findShown } from "../testing/skill-filter";
import {
  toolPageSteps,
  unmanagedFiles,
  undoInCursor,
} from "../testing/tool-page";

const sandbox = useCoreSandbox();
const { installInClaude, installUnevenly, openCursor, skillsInCursor } =
  toolPageSteps(sandbox);

function turnOnInCursor(...skillNames: string[]) {
  return sandbox
    .launchEngine()
    .turnOnSkills({ targetId: "cursor", skillNames });
}

function shownSwitches() {
  return screen
    .getAllByRole("switch")
    .map((toggle) => toggle.getAttribute("aria-label"));
}

describe("turning on many Skills in one AI tool", () => {
  it("shows what each repository has on and turns on the rest of one", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    expect(await findFilter("On 1")).toBeInTheDocument();
    // Three repositories start closed, as an overview.
    expect(screen.queryByRole("listitem", { name: "alpha" })).toBeNull();
    const tools = within(screen.getByRole("region", { name: "acme/tools" }));
    expect(tools.getByText("0 of 2 on")).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "studio/notes" })).getByText(
        "All 1 on"
      )
    ).toBeVisible();

    await user.click(
      tools.getByRole("button", { name: "Turn on all from acme/tools" })
    );

    await expectToast("Turned on 2 Skills in Cursor.");
    expect(await tools.findByText("All 2 on")).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(await skillsInCursor()).toEqual(["alpha", "beta", "notes"]);

    await click(undoInCursor);
    await tools.findByRole("button", { name: "Turn on all from acme/tools" });
    expect(await skillsInCursor()).toEqual(["notes"]);
  });

  it("lists only what is off, or only what is on", async () => {
    await installUnevenly();
    const { user } = await openCursor();
    expect(await findShown("All 4")).toBeVisible();
    const messages = observeAnnouncements();
    await chooseFilter(user, "Off 3");
    expect(
      screen.getByRole("button", { name: "Turn on all Skills" })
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
    await chooseFilter(user, "On 2");
    expect(shownSwitches()).toEqual(["alpha in Cursor", "notes in Cursor"]);
    // Those would turn on Skills this list leaves out.
    expect(screen.queryByRole("button", { name: /^Turn on/ })).toBeNull();

    await chooseFilter(user, "All 4");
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
    await chooseFilter(user, "Off 1");
    await user.click(screen.getByRole("switch", { name: "notes in Cursor" }));
    expect(await findFilter("Off 0")).toBeDisabled();
    expect(await findShown("All 4")).toBeVisible();
    await click("studio/notes");
    await user.click(screen.getByRole("switch", { name: "notes in Cursor" }));
    await findFilter("Off 1");
    expect(await findShown("All 4")).toBeVisible();
    expect(screen.getByRole("region", { name: "acme/tools" })).toBeVisible();
  });

  it("says when the filter hides what a search is for", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    await chooseFilter(user, "On 1");
    await user.type(screen.getByRole("searchbox"), "alpha");
    expect(
      screen.getByRole("heading", { name: "No Skills here match “alpha”" })
    ).toBeVisible();
    await click("Search every Skill");
    expect(await findSkillRow("alpha")).toBeVisible();
    expect(await findShown("All 1")).toBeVisible();
    expect(screen.getByRole("searchbox")).toHaveFocus();
  });

  it("doesn't offer to search the rest when nothing there matches either", async () => {
    await installUnevenly();
    const { user } = await openCursor();
    await chooseFilter(user, "On 1");
    await user.type(screen.getByRole("searchbox"), "nothing like it");
    expect(
      screen.queryByRole("button", { name: "Search every Skill" })
    ).toBeNull();
    // The search box has one too.
    const [, clear] = screen.getAllByRole("button", { name: "Clear search" });
    await user.click(clear!);
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(await findSkillRow("notes")).toBeVisible();
    expect(await findShown("On 1")).toBeVisible();
  });

  it("counts what a search finds behind the filter, even with some in the list", async () => {
    await installUnevenly();
    await turnOnInCursor("alpha");
    const { user } = await openCursor();
    await chooseFilter(user, "On 2");
    await user.type(screen.getByRole("searchbox"), "acme");
    expect(shownSwitches()).toEqual(["alpha in Cursor"]);
    expect(await findShown("On 1")).toBeVisible();
    await chooseFilter(user, "All 2");
    expect(shownSwitches()).toEqual(["alpha in Cursor", "beta in Cursor"]);
    await user.clear(screen.getByRole("searchbox"));
    expect(await findShown("All 4")).toBeVisible();
  });

  it("counts matches added outside Loadout too, which the filter hides", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("cursor", "note-taker", unmanagedFiles);
    const { user } = await openCursor();
    await chooseFilter(user, "On 1");
    await user.type(screen.getByRole("searchbox"), "note");
    expect(await findShown("On 1")).toBeVisible();
    await chooseFilter(user, "All 2");
    expect(
      screen.getByRole("listitem", {
        name: "note-taker, added outside Loadout",
      })
    ).toBeVisible();
  });

  it("starts each AI tool on all of its Skills", async () => {
    await installUnevenly();
    const { user } = await openCursor();
    await chooseFilter(user, "Off 3");
    await openTool(user, "Claude Code");
    expect(await findShown("All 4")).toBeVisible();
    await openTool(user, "Cursor");
    expect(await findShown("All 4")).toBeVisible();
  });

  it("offers one button for everything when several repositories are off", async () => {
    await installUnevenly();
    const { click } = await openCursor();
    await click("Turn on all Skills");
    await expectToast("Turned on 3 Skills in Cursor.");
    expect(await findFilter("On 4")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Turn on/ })).toBeNull();
  });

  it("offers it for whatever was added since", async () => {
    await installInClaude();
    await turnOnInCursor("alpha", "beta", "slides");

    for (const name of ["notes", "forms"]) {
      await sandbox.installSkill(`studio/${name}`, namedSkillFiles(name), []);
    }

    const { click } = await openCursor();
    await click("Turn on all Skills");
    await expectToast("Turned on 2 Skills in Cursor.");
    expect(await findFilter("On 5")).toBeInTheDocument();
  });

  it("puts back copies deleted outside Loadout along with the rest", async () => {
    await installUnevenly();
    await turnOnInCursor("alpha");
    await removePath(sandbox.skillFolderIn("cursor", "notes"));
    const { click } = await openCursor();
    await click("Turn on all Skills");
    await expectToast("Turned on 3 Skills in Cursor.");
    expect(await findFilter("On 4")).toBeInTheDocument();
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
      screen.getByRole("button", { name: "Turn on these from acme/tools" })
    ).toBeVisible();
    await user.clear(search);
    await user.type(search, "alpha");
    await click("Turn on from acme/tools");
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
      name: "Turn on all from acme/tools",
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
      name: "Turn on all from acme/tools",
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
      screen.getByRole("button", { name: "Turn on from acme/pdf" })
    ).toBeVisible();
  });

  it("asks about the AI tool's own version of one of them", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("cursor", "beta", unmanagedFiles);
    const { user } = await openCursor();
    const tools = within(screen.getByRole("region", { name: "acme/tools" }));
    await user.click(
      tools.getByRole("button", { name: "Turn on all from acme/tools" })
    );
    await expectToast("Turned on alpha in Cursor.");
    expect(await tools.findByText("1 of 2 on")).toBeVisible();
    expect(
      screen.getByRole("region", { name: /its own version of 1 Skill/ })
    ).toBeVisible();
    // Only the answer above can turn on what's left.
    expect(tools.queryByRole("button", { name: /^Turn on/ })).toBeNull();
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
