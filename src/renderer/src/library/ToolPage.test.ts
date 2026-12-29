import { readdir } from "node:fs/promises";
import { type UserEvent } from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn, removePath } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import {
  expectToast,
  findSideItem,
  openTool,
  tab,
  waitForSwitch,
} from "../testing/loadout-queries";
import { chooseFilter, findFilter, findShown } from "../testing/skill-filter";
import {
  toolPageSteps,
  unmanagedFiles,
  undoInCursor,
} from "../testing/tool-page";

const sandbox = useCoreSandbox();
const {
  installInClaude,
  installUnevenly,
  openCursor,
  turnOnEverything,
  skillsInCursor,
} = toolPageSteps(sandbox);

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

    await choose(/^Every Skill/);
    await click("Continue");

    await expectToast("Turned on 3 Skills in Cursor.");
    expect(await findFilter("On 3")).toBeInTheDocument();
    expect(await skillsInCursor()).toEqual(["alpha", "beta", "slides"]);
    expect(await findSideItem("Cursor")).toHaveTextContent("3");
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
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    await user.click(slides);
    await click("Continue");

    await expectToast("Turned on 2 Skills in Cursor.");
    expect(await findFilter("On 2")).toBeInTheDocument();
    expect(await skillsInCursor()).toEqual(["alpha", "beta"]);
  });

  it("lists everything as off when the user wants to pick", async () => {
    await installInClaude();
    const { user, click, choose, unmount } = await openCursor();
    await choose(/^Only the Skills I pick/);
    await click("Continue");
    expect(await findFilter("Off 3")).toBeInTheDocument();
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
    await screen.findByText("All 4 in your Library.");
    await click("Continue");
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
    await click("Continue");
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
    await click("Continue");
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
        "Turned off 2 Skills in Cursor. alpha is still on because it was modified there."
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
    expect(await findSideItem("Cursor")).toHaveTextContent("0");
    expect(question()).toBeVisible();
    await choose(/^Every Skill/);
    await click("Continue");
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
  await click("Continue");
  const codex = "Undo turning on Skills in OpenAI Codex";
  await screen.findByRole("button", { name: codex });
  await findFilter("On 3");
  await click(undoInCursor);
  await openTool(user, "Cursor");
  await vi.waitFor(() => expect(question()).toBeVisible());
  expect(screen.getByRole("button", { name: codex })).toBeVisible();
});

it.each(["on", "off"])(
  "still offers Undo if turning many Skills %s fails after it",
  async (state) => {
    await installUnevenly();
    const engine = sandbox.launchEngine();
    let failing = false;

    function unlessFailing<Request, Result>(
      change: (request: Request) => Promise<Result>
    ) {
      return async (request: Request) => {
        if (failing) {
          throw new Error("the disk is full");
        }

        return change(request);
      };
    }

    const { user, click } = await openCursor({
      ...engine,
      turnOnSkills: unlessFailing(engine.turnOnSkills),
      turnOffSkills: unlessFailing(engine.turnOffSkills),
    });
    await click("Turn on all from acme/tools");
    await chooseFilter(user, state === "on" ? "Off 1" : "On 3");
    failing = true;

    if (state === "on") {
      await click("Turn on from studio/slides");
    } else {
      await click("Turn off all… from acme/tools");
      await agreeToTurnOff(user, "2 Skills", "Cursor");
    }

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "the disk is full"
    );
    failing = false;
    await click(undoInCursor);
    await findFilter("On 1");
    expect(await skillsInCursor()).toEqual(["notes"]);
  }
);

it("lets the user try Undo again if it fails", async () => {
  await installInClaude();
  await sandbox.seedTargetFolder("cursor", "beta", unmanagedFiles);
  const engine = sandbox.launchEngine();
  const { click } = await turnOnEverything({
    ...engine,
    turnOffSkills: vi
      .fn<typeof engine.turnOffSkills>(engine.turnOffSkills)
      .mockRejectedValueOnce(new Error("the disk is full")),
  });
  await findFilter("On 2");
  await click(undoInCursor);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "the disk is full"
  );
  expect(await skillsInCursor()).toEqual(["alpha", "beta", "slides"]);
  expect(
    screen.getByRole("region", { name: /its own version of 1 Skill/ })
  ).toBeVisible();
  await click(undoInCursor);
  await vi.waitFor(() => expect(question()).toBeVisible());
  expect(await skillsInCursor()).toEqual(["beta"]);
  expect(screen.queryByRole("button", { name: undoInCursor })).toBeNull();
});

it("takes Undo away once Loadout stops managing the AI tool", async () => {
  await installInClaude();
  const { user } = await turnOnEverything();
  await screen.findByRole("button", { name: undoInCursor });
  await findFilter("On 3");
  await user.click(tab("Settings"));
  const manage = screen.getByRole("switch", {
    name: "Manage Skills for Cursor",
  });
  await user.click(manage);
  const dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: /^Leave/ }));
  await waitForSwitch("Manage Skills for Cursor", "off");
  expect(screen.queryByRole("button", { name: undoInCursor })).toBeNull();
  expect(await skillsInCursor()).toEqual(["alpha", "beta", "slides"]);
});

describe("a copy modified outside Loadout", () => {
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
    expect(toggle).toHaveAccessibleDescription("Modified outside Loadout");
    await click("Resolve… alpha in Cursor");
    await click("Replace it");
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

async function agreeToTurnOff(
  user: UserEvent,
  count: string,
  name: string,
  staying = "Everything in your Library stays."
) {
  const dialog = await screen.findByRole("alertdialog", {
    name: `Turn off ${count} in ${name}?`,
  });
  expect(dialog).toHaveTextContent(staying);
  await user.click(
    within(dialog).getByRole("button", { name: `Turn off ${count}` })
  );
}

describe("turning off many Skills in one AI tool", () => {
  it("counts only the ones it will turn off, which leaves out edited copies", async () => {
    await sandbox.enableTargets("cursor");

    for (const name of ["slides", "notes", "forms"]) {
      await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), [
        "cursor",
      ]);
    }

    await sandbox.seedTargetFolder("cursor", "notes", { "local.md": "mine" });
    await sandbox.seedTargetFolder("cursor", "own", unmanagedFiles);
    const { user, click } = await openCursor();
    expect(screen.queryByRole("button", { name: /^Turn off/ })).toBeNull();
    await chooseFilter(user, "On 3");
    await click("Turn off all Skills…");
    await agreeToTurnOff(
      user,
      "2 Skills",
      "Cursor",
      "Modified copies stay, and so does everything in your Library."
    );
    await expectToast("Turned off 2 Skills in Cursor.");
    expect(await skillsInCursor()).toEqual(["notes", "own"]);
    // Nothing is left that a switch can't do.
    expect(await findShown("On 1")).toBeVisible();
    expect(await findSideItem("Cursor")).toHaveTextContent("1");
    expect(screen.queryByRole("button", { name: /^Turn off/ })).toBeNull();
  });

  it("turns off one repository, or everything", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    await openTool(user, "Claude Code");
    await chooseFilter(user, "On 4");
    expect(
      screen.getByRole("button", { name: "Turn off all Skills…" })
    ).toBeVisible();
    await click("Turn off all… from acme/tools");
    await agreeToTurnOff(user, "2 Skills", "Claude Code");
    await expectToast("Turned off 2 Skills in Claude Code.");
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["notes", "slides"]);
  });

  it("only mentions modified copies that are in the list", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("claude-code", "notes", { mine: "mine" });
    const { user, click } = await openCursor();
    await openTool(user, "Claude Code");
    await chooseFilter(user, "On 4");
    await click("Turn off all… from acme/tools");
    await agreeToTurnOff(user, "2 Skills", "Claude Code");
    await expectToast("Turned off 2 Skills in Claude Code.");
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["notes", "slides"]);
  });

  it("takes away what Loadout last said about turning some on", async () => {
    await installInClaude();
    await sandbox.seedTargetFolder("cursor", "beta", unmanagedFiles);
    const { user, click } = await turnOnEverything();
    await user.click(await screen.findByRole("radio", { name: "Replace it" }));
    await click("Replace 1 folder");
    await expectToast("Turned on beta in Cursor.");
    await chooseFilter(user, "On 3");
    await click("Turn off all Skills…");
    await agreeToTurnOff(user, "3 Skills", "Cursor");
    await expectToast("Turned off 3 Skills in Cursor.");
    expect(screen.queryByText("Turned on beta in Cursor.")).toBeNull();
  });

  it("only turns off what a search leaves in the list", async () => {
    await installUnevenly();
    const { user, click } = await openCursor();
    await openTool(user, "Claude Code");
    await chooseFilter(user, "On 4");
    await user.type(screen.getByRole("searchbox"), "studio");
    await click("Turn off these Skills…");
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
    await chooseFilter(user, "On 4");
    await click("Turn off all… from acme/tools");
    await sandbox.seedTargetFolder("claude-code", "beta", { "a.md": "mine" });
    await agreeToTurnOff(user, "2 Skills", "Claude Code");
    await expectToast(
      "Turned off alpha in Claude Code. beta is still on because it was modified there."
    );
    expect(await findFilter("On 3")).toBeInTheDocument();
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
