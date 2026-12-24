import { readdir } from "node:fs/promises";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { expect, it, vi } from "vitest";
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
} from "../../../core/testing/skill-fixtures";
import {
  expectToast,
  findAddButton,
  findSkills,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();
const own = { "SKILL.md": "my own version", "private.txt": "mine" };
const toolNames = {
  "claude-code": "Claude Code",
  cursor: "Cursor",
  codex: "OpenAI Codex",
  "github-copilot": "GitHub Copilot",
} satisfies Record<SandboxTargetId, string>;

function checkbox(name: string) {
  return screen.getByRole("checkbox", { name });
}

function answersFor(name: string, target: SandboxTargetId) {
  return screen.queryByRole("radiogroup", {
    name: `${toolNames[target]}’s own ${name}`,
  });
}

function expectUndecided(name: string, target: SandboxTargetId) {
  const group = answersFor(name, target);
  expect(group).toBeVisible();
  expect(within(group!).queryByRole("radio", { checked: true })).toBeNull();
}

// Finds acme/skills and ticks everything for the given AI tools.
async function chooseAll(
  names: string[],
  targetIds: SandboxTargetId[],
  engine: CoreEngine = sandbox.launchEngine()
) {
  sandbox.github.publish("acme/skills", { files: collectionFiles(names) });
  const user = userEvent.setup();
  renderLoadout(engine);
  await findSkills(user, "acme/skills");
  for (const name of names)
    await user.click(await screen.findByRole("checkbox", { name }));
  for (const id of targetIds) await user.click(checkbox(toolNames[id]));
  return {
    user,
    decide: async (
      name: string,
      target: SandboxTargetId,
      answer: "Keep it" | "Replace it"
    ) => {
      const group = await vi.waitFor(() => {
        const found = answersFor(name, target);
        expect(found).toBeVisible();
        return found!;
      });
      await user.click(within(group).getByRole("radio", { name: answer }));
    },
  };
}

function filesOf(name: string, target: SandboxTargetId) {
  return filesIn(sandbox.skillFolderIn(target, name));
}

it("asks about a folder only once its Skill and AI tool are both ticked", async () => {
  await sandbox.enableTargets("claude-code", "cursor");
  await sandbox.seedTargetFolder("cursor", "beta", own);
  const { user, decide } = await chooseAll(["alpha", "beta"], ["claude-code"]);
  await findAddButton("Add 2 Skills");
  expect(answersFor("beta", "cursor")).toBeNull();
  await user.click(checkbox("Cursor"));
  const group = answersFor("beta", "cursor")!;
  expect(within(group).queryByRole("radio", { checked: true })).toBeNull();
  const add = screen.getByRole("button", { name: "Add 2 Skills" });
  expect(add).toBeDisabled();
  expect(add).toHaveAccessibleDescription(
    "First choose what happens to the existing beta in Cursor."
  );
  await decide("beta", "cursor", "Keep it");
  expect(add).toBeEnabled();
  expect(add).toHaveAccessibleDescription(
    "They’ll be on in Claude Code and Cursor, except beta in Cursor."
  );
  await user.click(add);
  await expectToast("Added 2 Skills to your Library.");
  expect(await filesOf("beta", "cursor")).toEqual(own);
  expect(await filesOf("beta", "claude-code")).toEqual(namedSkillFiles("beta"));
  expect(await filesOf("alpha", "cursor")).toEqual(namedSkillFiles("alpha"));
});

it("says what will be deleted before replacing it", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.seedTargetFolder("cursor", "alpha", own);
  const { user, decide } = await chooseAll(["alpha"], ["cursor"]);
  await decide("alpha", "cursor", "Replace it");
  const add = await findAddButton("Add 1 Skill and replace 1 folder");
  expect(add).toHaveAccessibleDescription(
    "The existing alpha in Cursor will be deleted for good."
  );
  expect(await filesOf("alpha", "cursor")).toEqual(own);
  await user.click(add);
  await expectToast("Added alpha to your Library.");
  expect(await filesOf("alpha", "cursor")).toEqual(namedSkillFiles("alpha"));
});

it("never takes the second half of a double click as agreement", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.seedTargetFolder("cursor", "alpha", own);
  const { decide } = await chooseAll(["alpha"], ["cursor"]);
  await decide("alpha", "cursor", "Replace it");
  const add = await findAddButton();
  await fireEvent.click(add, { detail: 2 });
  await Promise.resolve();
  expect(add).toBeVisible();
  expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([]);
});

it("explains a folder it will skip and adds the Skill everywhere else", async () => {
  await sandbox.enableTargets("claude-code", "cursor");
  const notes = { "notes.md": "my notes, not a Skill" };
  await sandbox.seedTargetFolder("cursor", "alpha", notes);
  const { user } = await chooseAll(["alpha"], ["claude-code", "cursor"]);
  expect(
    await screen.findByText(
      "Cursor already has a folder named alpha that isn't a Skill, and Loadout won't overwrite it. Move or rename that folder, then try again. Loadout will skip it there."
    )
  ).toBeVisible();
  expect(screen.queryByRole("radio")).toBeNull();
  const add = await findAddButton("Add 1 Skill");
  expect(add).toHaveAccessibleDescription(
    "It’ll be on in Claude Code. Cursor won’t get it."
  );
  await user.click(add);
  await expectToast("Added alpha to your Library.");
  expect(await filesOf("alpha", "claude-code")).toEqual(
    namedSkillFiles("alpha")
  );
  expect(await filesOf("alpha", "cursor")).toEqual(notes);
});

it("doesn't promise a Skill will be on where its folder is kept", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.seedTargetFolder("cursor", "alpha", own);
  const { user, decide } = await chooseAll(["alpha"], ["cursor"]);
  await decide("alpha", "cursor", "Keep it");
  const add = await findAddButton("Add 1 Skill");
  expect(add).toHaveAccessibleDescription(
    "It goes in your Library only, because Cursor keeps what it has."
  );
  await user.click(add);
  await expectToast("Added alpha to your Library.");
  expect(await filesOf("alpha", "cursor")).toEqual(own);
});

it("only says who else can use a copy where there will be one", async () => {
  await sandbox.enableTargets("codex");
  await sandbox.installAiTool("cursor");
  await sandbox.seedTargetFolder("codex", "alpha", own);
  const { decide } = await chooseAll(["alpha"], ["codex"]);
  const note = "Cursor can already use OpenAI Codex’s copy.";
  await decide("alpha", "codex", "Keep it");
  expect(screen.queryByText(note)).toBeNull();
  await decide("alpha", "codex", "Replace it");
  expect(screen.getByText(note)).toBeVisible();
});

it("answers for many folders at once, then replaces exactly those left chosen", async () => {
  const targets = ["claude-code", "cursor", "codex"] as const;
  await sandbox.enableTargets(...targets);
  for (const target of targets)
    await sandbox.seedTargetFolder(target, "alpha", own);
  await sandbox.seedTargetFolder("cursor", "beta", own);
  const { user, decide } = await chooseAll(["alpha", "beta"], [...targets]);
  expect(
    await screen.findByText("4 of these folders already exist.")
  ).toBeVisible();
  expect(
    screen.getByText("First choose what happens to 4 existing folders.")
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Replace all" }));
  expect(
    screen.getByText("4 existing folders will be deleted for good.")
  ).toBeVisible();
  await decide("alpha", "codex", "Keep it");
  await user.click(await findAddButton("Add 2 Skills and replace 3 folders"));
  await expectToast("Added 2 Skills to your Library.");
  expect(await filesOf("alpha", "codex")).toEqual(own);
  for (const [name, target] of [
    ["alpha", "claude-code"],
    ["alpha", "cursor"],
    ["beta", "cursor"],
  ] as const)
    expect(await filesOf(name, target)).toEqual(namedSkillFiles(name));
});

it("forgets an answer when its Skill, AI tool or folder goes away", async () => {
  await sandbox.enableTargets("claude-code", "cursor");
  const folder = await sandbox.seedTargetFolder("cursor", "alpha", own);
  const { user, decide } = await chooseAll(["alpha"], ["cursor"]);
  for (const name of ["alpha", "Cursor"]) {
    await decide("alpha", "cursor", "Replace it");
    await user.click(checkbox(name));
    expect(answersFor("alpha", "cursor")).toBeNull();
    await user.click(checkbox(name));
    expectUndecided("alpha", "cursor");
  }
  await decide("alpha", "cursor", "Replace it");
  await removePath(folder);
  await fireEvent.focus(window);
  await vi.waitFor(() => expect(answersFor("alpha", "cursor")).toBeNull());
  // The answer it was on went away, so continue at the action.
  expect(await findAddButton("Add 1 Skill")).toHaveFocus();
  await sandbox.seedTargetFolder("cursor", "alpha", own);
  await fireEvent.focus(window);
  await vi.waitFor(() => expectUndecided("alpha", "cursor"));
});

it("keeps an answer through a refresh and never extends it to a new folder", async () => {
  await sandbox.enableTargets("claude-code", "cursor");
  await sandbox.seedTargetFolder("cursor", "alpha", own);
  const { user, decide } = await chooseAll(
    ["alpha"],
    ["claude-code", "cursor"]
  );
  await decide("alpha", "cursor", "Replace it");
  await findAddButton("Add 1 Skill and replace 1 folder");
  // It appears after the last look, so only the final check can find it.
  await sandbox.seedTargetFolder("claude-code", "alpha", own);
  await user.click(
    screen.getByRole("button", { name: "Add 1 Skill and replace 1 folder" })
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The folders in your AI tools changed. Check your answers and try again."
  );
  expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([]);
  expect(
    within(answersFor("alpha", "claude-code")!).queryByRole("radio", {
      checked: true,
    })
  ).toBeNull();
  expect(
    within(answersFor("alpha", "cursor")!).getByRole("radio", {
      name: "Replace it",
    })
  ).toBeChecked();
  await decide("alpha", "claude-code", "Keep it");
  await user.click(await findAddButton("Add 1 Skill and replace 1 folder"));
  await expectToast("Added alpha to your Library.");
  expect(await filesOf("alpha", "claude-code")).toEqual(own);
});

it("never acts on an answer given after Add was pressed", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.seedTargetFolder("cursor", "alpha", own);
  const engine = sandbox.launchEngine();
  const last = gate();
  let hold = false;
  const { user, decide } = await chooseAll(["alpha"], ["cursor"], {
    ...engine,
    async findPlacementConflicts(names, targets) {
      if (hold) await last.waiting;
      return engine.findPlacementConflicts(names, targets);
    },
  });
  await decide("alpha", "cursor", "Keep it");
  const add = await findAddButton("Add 1 Skill");
  hold = true;
  await user.click(add);
  await decide("alpha", "cursor", "Replace it");
  last.release();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Your choices changed before Loadout added anything. Check them and try again."
  );
  expect(await filesOf("alpha", "cursor")).toEqual(own);
  expect(await engine.listLibrarySkills()).toEqual([]);
  // Now that it's what they see, they can go ahead.
  hold = false;
  await user.click(await findAddButton("Add 1 Skill and replace 1 folder"));
  await expectToast("Added alpha to your Library.");
  expect(await filesOf("alpha", "cursor")).toEqual(namedSkillFiles("alpha"));
});

it.each(["was edited", "is a different one"])(
  "asks again once the folder it may replace %s",
  async (change) => {
    await sandbox.enableTargets("cursor");
    const folder = await sandbox.seedTargetFolder("cursor", "alpha", own);
    const { decide } = await chooseAll(["alpha"], ["cursor"]);
    await decide("alpha", "cursor", "Replace it");
    await findAddButton();
    if (change !== "was edited") await removePath(folder);
    await sandbox.seedTargetFolder("cursor", "alpha", {
      ...own,
      "private.txt": "written since",
    });
    await fireEvent.focus(window);
    await vi.waitFor(() => expectUndecided("alpha", "cursor"));
    expect(screen.getByRole("button", { name: "Add 1 Skill" })).toBeDisabled();
  }
);

it("asks again when the user picks another version to replace it with", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.seedTargetFolder("cursor", "pdf-tools", own);
  sandbox.github.publish("acme/skills", {
    files: {
      "beta/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
      "stable/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
    },
  });
  const user = userEvent.setup();
  renderLoadout(sandbox.launchEngine());
  await findSkills(user, "acme/skills");
  await user.click(await screen.findByRole("checkbox", { name: "pdf-tools" }));
  await user.click(checkbox("Cursor"));
  await user.click(screen.getByRole("radio", { name: /^stable/ }));
  await user.click(await screen.findByRole("radio", { name: "Replace it" }));
  await findAddButton("Add 1 Skill and replace 1 folder");
  await user.click(screen.getByRole("radio", { name: /^beta/ }));
  expectUndecided("pdf-tools", "cursor");
  expect(screen.getByRole("button", { name: "Add 1 Skill" })).toBeDisabled();
});

it("asks again when a folder it may replace has stopped being a Skill", async () => {
  await sandbox.enableTargets("cursor");
  const folder = await sandbox.seedTargetFolder("cursor", "alpha", own);
  const { user, decide } = await chooseAll(["alpha"], ["cursor"]);
  await decide("alpha", "cursor", "Replace it");
  const add = await findAddButton();
  await removePath(join(folder, "SKILL.md"));
  await user.click(add);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The folders in your AI tools changed."
  );
  expect(screen.getByText(/isn't a Skill.*Loadout will skip it/)).toBeVisible();
  expect(await filesIn(folder)).toEqual({ "private.txt": "mine" });
});

it("won't add anything until it can check the folders", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.seedTargetFolder("cursor", "alpha", own);
  const engine = sandbox.launchEngine();
  const pending = gate();
  let failing = false;
  let slow = false;
  const { user, decide } = await chooseAll(["alpha"], ["cursor"], {
    ...engine,
    async findPlacementConflicts(names, targets) {
      if (failing) throw new Error("Could not read folders");
      if (slow) await pending.waiting;
      return engine.findPlacementConflicts(names, targets);
    },
  });
  await decide("alpha", "cursor", "Replace it");
  await findAddButton();
  failing = true;
  await fireEvent.focus(window);
  const retry = await screen.findByRole("button", { name: "Try again" });
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Loadout couldn't check for existing folders: Could not read folders"
  );
  expect(screen.queryByRole("button", { name: /^Add/ })).toBeNull();
  failing = false;
  slow = true;
  await user.click(retry);
  const add = screen.getByRole("button", {
    name: "Add 1 Skill and replace 1 folder",
  });
  expect(add).toHaveAttribute("aria-disabled", "true");
  await user.click(add);
  expect(await engine.listLibrarySkills()).toEqual([]);
  pending.release();
  await user.click(await findAddButton());
  await expectToast("Added alpha to your Library.");
});

it("ignores an older check that finishes last", async () => {
  await sandbox.enableTargets("cursor");
  const engine = sandbox.launchEngine();
  const old = gate();
  const reached = gate();
  let hold = false;
  await chooseAll(["alpha"], ["cursor"], {
    ...engine,
    async findPlacementConflicts(names, targets) {
      const found = await engine.findPlacementConflicts(names, targets);
      if (hold) {
        hold = false;
        reached.release();
        await old.waiting;
      }
      return found;
    },
  });
  await findAddButton();
  hold = true;
  await fireEvent.focus(window);
  await reached.waiting;
  await sandbox.seedTargetFolder("cursor", "alpha", own);
  await fireEvent.focus(window);
  await vi.waitFor(() => expect(answersFor("alpha", "cursor")).toBeVisible());
  old.release();
  await new Promise((resolve) => setTimeout(resolve));
  expect(answersFor("alpha", "cursor")).toBeVisible();
});

it("treats a differently spelled folder as the same one only where the disk does", async () => {
  await sandbox.enableTargets("cursor");
  const folder = await sandbox.seedTargetFolder("cursor", "PDF-Tools", own);
  const skillsFolder = sandbox.skillsFolderOf("cursor");
  const sameFolder = await readdir(join(skillsFolder, "pdf-tools")).then(
    () => true,
    () => false
  );
  sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const user = userEvent.setup();
  renderLoadout(sandbox.launchEngine());
  await findSkills(user, "acme/pdf-tools");
  await user.click(await screen.findByRole("checkbox", { name: "pdf-tools" }));
  await user.click(checkbox("Cursor"));
  if (sameFolder)
    await user.click(await screen.findByRole("radio", { name: "Replace it" }));
  await user.click(await findAddButton());
  await expectToast("Added pdf-tools to your Library.");
  expect((await readdir(skillsFolder)).toSorted()).toEqual(
    sameFolder ? ["pdf-tools"] : ["PDF-Tools", "pdf-tools"]
  );
  expect(await filesIn(folder)).toEqual(sameFolder ? pdfToolsFiles : own);
});
