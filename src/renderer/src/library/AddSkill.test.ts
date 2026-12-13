import { join } from "node:path";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import {
  pdfToolsFiles,
  skillMarkdown,
} from "../../../core/testing/skill-fixtures";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();

async function findSkill(user: UserEvent, sourceInput: string) {
  await user.click(await screen.findByRole("button", { name: "Add Skill" }));
  await user.type(
    screen.getByRole("textbox", { name: "GitHub repository" }),
    sourceInput
  );
  await user.click(screen.getByRole("button", { name: "Find Skill" }));
}

function listedTexts(list: HTMLElement): string[] {
  return within(list)
    .getAllByRole("listitem")
    .map((item) => item.textContent?.trim() ?? "");
}

describe("Add Skill", () => {
  it("previews the Skill's name, description, Source and files before anything is installed", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(user, "https://github.com/acme/pdf-tools");

    const preview = await screen.findByRole("region", { name: "pdf-tools" });
    expect(
      within(preview).getByText("Fill in and merge PDF forms.")
    ).toBeInTheDocument();
    expect(within(preview).getByText("acme/pdf-tools")).toBeInTheDocument();
    expect(
      listedTexts(within(preview).getByRole("list", { name: "Files" }))
    ).toEqual(["SKILL.md", "reference/forms.md"]);
    expect(within(preview).queryByRole("note")).not.toBeInTheDocument();
    expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([]);
  });

  it("warns that the Skill includes scripts without stopping the user from installing it", async () => {
    await sandbox.enableTargets("claude-code");
    sandbox.github.publish("acme/pdf-tools", {
      files: { ...pdfToolsFiles, "scripts/fill_form.py": "print('filling')" },
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(user, "acme/pdf-tools");

    const notice = await screen.findByRole("note");
    expect(notice).toHaveTextContent("This Skill includes scripts");
    expect(
      listedTexts(within(notice).getByRole("list", { name: "Scripts" }))
    ).toEqual(["scripts/fill_form.py"]);
    expect(screen.getByRole("button", { name: "Install Skill" })).toBeEnabled();
  });

  it("installs into the Targets the user keeps selected and shows the Skill in the Library", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");

    const targetChoice = await screen.findByRole("group", {
      name: "Install into",
    });
    expect(
      within(targetChoice).getByRole("checkbox", { name: "Claude Code" })
    ).toBeChecked();
    await user.click(
      within(targetChoice).getByRole("checkbox", { name: "Cursor" })
    );
    await user.click(screen.getByRole("button", { name: "Install Skill" }));

    expect(
      await screen.findByText("pdf-tools was installed in Claude Code.")
    ).toHaveRole("status");
    const installed = screen.getByRole("listitem", { name: "pdf-tools" });
    expect(
      within(installed).getByText("Fill in and merge PDF forms.")
    ).toBeInTheDocument();
    expect(within(installed).getByText("acme/pdf-tools")).toBeInTheDocument();
    expect(
      within(installed).getByRole("switch", { name: "Claude Code" })
    ).toBeChecked();
    expect(
      within(installed).getByRole("switch", { name: "Cursor" })
    ).not.toBeChecked();
  });

  it("adds the Skill to the Library only when no Target is enabled yet", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");

    expect(
      await screen.findByText(/No Targets are enabled yet/)
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add to Library" }));

    expect(
      await screen.findByText("pdf-tools was added to your Library.")
    ).toHaveRole("status");
    expect(
      within(screen.getByRole("listitem", { name: "pdf-tools" })).getByText(
        "Not active in any Target"
      )
    ).toBeInTheDocument();
  });

  it("does not offer a previously enabled Target while it is paused by a Skills Folder clash", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(
      sandbox.launchEngineWithEnv({
        OPENCODE_CONFIG_DIR: join(sandbox.homeDir, ".claude"),
      })
    );

    await findSkill(user, "acme/pdf-tools");

    const targetChoice = await screen.findByRole("group", {
      name: "Install into",
    });
    expect(
      within(targetChoice).queryByRole("checkbox", { name: "Claude Code" })
    ).not.toBeInTheDocument();
    expect(
      within(targetChoice).getByRole("checkbox", { name: "Cursor" })
    ).toBeChecked();
  });

  it("explains why a Source can't be added and lets the user try another link", async () => {
    sandbox.github.publish("acme/notes", {
      files: { "SKILL.md": skillMarkdown("name: notes") },
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(user, "acme/notes");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't fetch that Skill: SKILL.md frontmatter needs a description."
    );
    expect(
      screen.getByRole("textbox", { name: "GitHub repository" })
    ).toHaveValue("acme/notes");
    expect(screen.getByRole("button", { name: "Find Skill" })).toBeEnabled();
  });

  it("keeps the preview open when installation fails so the user can deselect a conflicting Target and retry", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "notes.md": "my notes, not a Skill",
    });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");

    await user.click(
      await screen.findByRole("button", { name: "Install Skill" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't install pdf-tools: Cursor already has a folder named pdf-tools"
    );
    const targetChoice = screen.getByRole("group", { name: "Install into" });
    await user.click(
      within(targetChoice).getByRole("checkbox", { name: "Cursor" })
    );
    await user.click(screen.getByRole("button", { name: "Install Skill" }));

    expect(
      await screen.findByText("pdf-tools was installed in Claude Code.")
    ).toHaveRole("status");
  });

  it("asks before installing over a same-named Unmanaged Skill, and leaves it alone when the user skips that Target", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const unmanaged = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");

    await user.click(
      await screen.findByRole("button", { name: "Install Skill" })
    );
    const prompt = await screen.findByRole("alertdialog", {
      name: "Cursor already has an Unmanaged Skill named pdf-tools",
    });
    await user.click(
      within(prompt).getByRole("button", { name: "Skip that Target" })
    );

    expect(
      await screen.findByText("pdf-tools was installed in Claude Code.")
    ).toHaveRole("status");
    expect(await filesIn(unmanaged)).toEqual({ "SKILL.md": "my own version" });
    expect(
      within(
        screen.getByRole("region", { name: "Unmanaged Skills" })
      ).getByRole("listitem", { name: "pdf-tools in Cursor" })
    ).toBeInTheDocument();
  });

  it("installs over a same-named Unmanaged Skill when the user chooses to overwrite it", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const unmanaged = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");

    await user.click(
      await screen.findByRole("button", { name: "Install Skill" })
    );
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Overwrite unmanaged folder",
      })
    );

    expect(
      await screen.findByText(
        "pdf-tools was installed in Claude Code and Cursor."
      )
    ).toHaveRole("status");
    expect(await filesIn(unmanaged)).toEqual(pdfToolsFiles);
    expect(
      screen.queryByRole("region", { name: "Unmanaged Skills" })
    ).not.toBeInTheDocument();
  });

  it("lets the user cancel out of Add Skill back to the Library", async () => {
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(await screen.findByRole("button", { name: "Add Skill" }));
    expect(
      screen.getByRole("heading", { name: "Add Skill" })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      screen.getByRole("heading", { name: "Library" })
    ).toBeInTheDocument();
  });
});

describe("Library", () => {
  it("explains why when the Library cannot be opened", async () => {
    renderLoadout({
      ...sandbox.launchEngine(),
      listLibrarySkills: () => Promise.reject(new Error("permission denied")),
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't open your Library: permission denied"
    );
  });

  it("shows only the error alert when refreshing the Library fails after adding a Skill", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    let listCalls = 0;
    const user = userEvent.setup();
    renderLoadout({
      ...engine,
      listLibrarySkills: () => {
        listCalls += 1;
        return listCalls === 1
          ? engine.listLibrarySkills()
          : Promise.reject(new Error("disk read failed"));
      },
    });
    await findSkill(user, "acme/pdf-tools");

    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't open your Library: disk read failed"
    );
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
  it("shows that the Library is empty on first launch", async () => {
    renderLoadout(sandbox.launchEngine());

    expect(
      await screen.findByText(
        "Your Library is empty. Add a Skill from GitHub to get started."
      )
    ).toBeInTheDocument();
  });

  it("lists installed Skills with their Source and active Targets after loadout restarts", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "cursor",
      "claude-code",
    ]);

    renderLoadout(sandbox.launchEngine());

    const installed = await screen.findByRole("listitem", {
      name: "pdf-tools",
    });
    expect(within(installed).getByText("acme/pdf-tools")).toBeInTheDocument();
    expect(within(installed).queryByText(/Pinned/)).not.toBeInTheDocument();
    for (const targetName of ["Claude Code", "Cursor"]) {
      expect(
        within(installed).getByRole("switch", { name: targetName })
      ).toBeChecked();
    }
  });
});

const releaseNotesSkill = skillMarkdown(
  "name: release-notes\ndescription: Drafts release notes from merged pull requests."
);

const acmeSkillsFiles = {
  "README.md": "# Acme Skills",
  "skills/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
  "skills/pdf-tools/reference/forms.md": "# Filling in forms",
  "skills/release-notes/SKILL.md": releaseNotesSkill,
  "skills/release-notes/scripts/collect.py": "print('collecting')",
};

function skillChoice(name: string): HTMLElement {
  return within(screen.getByRole("group", { name: /^Skills in / })).getByRole(
    "listitem",
    { name }
  );
}

describe("Add Skill from a multi-skill Source", () => {
  it("offers a checklist of every Skill in the Source, with previews and script notices", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(user, "https://github.com/acme/skills");

    const checklist = await screen.findByRole("group", {
      name: "Skills in acme/skills",
    });
    expect(within(checklist).getAllByRole("checkbox")).toHaveLength(2);
    for (const name of ["pdf-tools", "release-notes"]) {
      expect(
        within(checklist).getByRole("checkbox", { name })
      ).not.toBeChecked();
    }
    const pdfTools = skillChoice("pdf-tools");
    expect(
      within(pdfTools).getByText("Fill in and merge PDF forms.")
    ).toBeInTheDocument();
    expect(within(pdfTools).getByText("skills/pdf-tools")).toBeInTheDocument();
    expect(within(pdfTools).queryByRole("note")).not.toBeInTheDocument();
    expect(
      listedTexts(within(pdfTools).getByRole("list", { name: "Files" }))
    ).toEqual(["SKILL.md", "reference/forms.md"]);
    const releaseNotes = skillChoice("release-notes");
    const notice = within(releaseNotes).getByRole("note");
    expect(notice).toHaveTextContent("This Skill includes scripts");
    expect(
      listedTexts(within(notice).getByRole("list", { name: "Scripts" }))
    ).toEqual(["scripts/collect.py"]);
    expect(
      screen.getByRole("button", { name: "Add to Library" })
    ).toBeDisabled();
  });

  it("installs only the Skills the user picks", async () => {
    await sandbox.enableTargets("claude-code");
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/skills");

    await user.click(
      within(
        await screen.findByRole("group", { name: /^Skills in / })
      ).getByRole("checkbox", { name: "release-notes" })
    );
    await user.click(screen.getByRole("button", { name: "Install Skill" }));

    expect(
      await screen.findByText("release-notes was installed in Claude Code.")
    ).toHaveRole("status");
    expect(
      (await sandbox.launchEngine().listLibrarySkills()).map(
        (skill) => skill.name
      )
    ).toEqual(["release-notes"]);
    const installed = screen.getByRole("listitem", { name: "release-notes" });
    expect(within(installed).getByText("acme/skills")).toBeInTheDocument();
    expect(
      within(installed).getByText("skills/release-notes")
    ).toBeInTheDocument();
  });

  it("installs several picked Skills together", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/skills");
    const checklist = await screen.findByRole("group", {
      name: /^Skills in /,
    });

    await user.click(
      within(checklist).getByRole("checkbox", { name: "pdf-tools" })
    );
    await user.click(
      within(checklist).getByRole("checkbox", { name: "release-notes" })
    );
    await user.click(screen.getByRole("button", { name: "Install 2 Skills" }));

    expect(
      await screen.findByText(
        "pdf-tools and release-notes were installed in Claude Code and Cursor."
      )
    ).toHaveRole("status");
  });

  it("asks about a same-named Unmanaged Skill only for the picked Skill it collides with", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const unmanaged = await sandbox.seedTargetFolder(
      "cursor",
      "release-notes",
      { "SKILL.md": "my own version" }
    );
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/skills");
    const checklist = await screen.findByRole("group", {
      name: /^Skills in /,
    });
    await user.click(
      within(checklist).getByRole("checkbox", { name: "pdf-tools" })
    );
    await user.click(
      within(checklist).getByRole("checkbox", { name: "release-notes" })
    );

    await user.click(screen.getByRole("button", { name: "Install 2 Skills" }));
    const prompt = await screen.findByRole("alertdialog", {
      name: "Cursor already has an Unmanaged Skill named release-notes",
    });
    await user.click(
      within(prompt).getByRole("button", { name: "Skip that Target" })
    );

    expect(
      await screen.findByText(
        "pdf-tools was installed in Claude Code and Cursor. release-notes was installed in Claude Code."
      )
    ).toHaveRole("status");
    expect(await filesIn(unmanaged)).toEqual({ "SKILL.md": "my own version" });
  });

  it("lists folders that can't be installed, with the reason", async () => {
    sandbox.github.publish("acme/skills", {
      files: {
        ...acmeSkillsFiles,
        "skills/broken/SKILL.md": skillMarkdown("name: broken"),
      },
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(user, "acme/skills");

    const rejected = await screen.findByRole("region", {
      name: "Folders loadout can't install",
    });
    expect(listedTexts(within(rejected).getByRole("list"))).toEqual([
      "skills/broken: SKILL.md frontmatter needs a description.",
    ]);
  });
});

describe("Add Skill from a folder, branch, tag or commit link", () => {
  it("previews only the Skill in a linked folder, with the branch it tracks", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(
      user,
      "https://github.com/acme/skills/tree/main/skills/pdf-tools"
    );

    const preview = await screen.findByRole("region", { name: "pdf-tools" });
    expect(factsIn(preview)).toEqual({
      Source: "acme/skills",
      Folder: "skills/pdf-tools",
      Branch: "main",
    });
    expect(
      screen.queryByRole("group", { name: /^Skills in / })
    ).not.toBeInTheDocument();
  });

  it("shows a tag link as pinned, and keeps the installed Skill marked as pinned in the Library", async () => {
    const tagged = sandbox.github.publish("acme/skills", {
      files: acmeSkillsFiles,
    });
    sandbox.github.tag("acme/skills", "v1.0", tagged.commitSha);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(
      user,
      "https://github.com/acme/skills/tree/v1.0/skills/pdf-tools"
    );
    const preview = await screen.findByRole("region", { name: "pdf-tools" });
    expect(factsIn(preview)).toEqual({
      Source: "acme/skills",
      Folder: "skills/pdf-tools",
      "Pinned to": "v1.0",
    });
    await user.click(screen.getByRole("button", { name: "Add to Library" }));

    const installed = await screen.findByRole("listitem", {
      name: "pdf-tools",
    });
    expect(within(installed).getByText("Pinned to v1.0")).toBeInTheDocument();
    expect(within(installed).getByText("acme/skills")).toBeInTheDocument();
    expect(within(installed).getByText("skills/pdf-tools")).toBeInTheDocument();
  });

  it("shortens a full commit SHA when showing what a Skill is pinned to", async () => {
    const pinned = sandbox.github.publish("acme/pdf-tools", {
      files: pdfToolsFiles,
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(
      user,
      `https://github.com/acme/pdf-tools/commit/${pinned.commitSha}`
    );

    const preview = await screen.findByRole("region", { name: "pdf-tools" });
    expect(factsIn(preview)["Pinned to"]).toBe(pinned.commitSha.slice(0, 7));
  });
});

describe("Add Skill when the Library already has a Skill with that name", () => {
  it("says a Skill from the same Source is already in the Library instead of offering to install it again", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(user, "acme/pdf-tools");

    const preview = await screen.findByRole("region", { name: "pdf-tools" });
    expect(
      within(preview).getByText("Already in your Library")
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Install|Add to Library/ })
    ).not.toBeInTheDocument();
  });

  it("blocks a same-named Skill from a different Source and tells the user to remove the existing one first", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    sandbox.github.publish("someone-else/pdf-tools", {
      files: {
        "SKILL.md": skillMarkdown(
          "name: pdf-tools\ndescription: A different PDF Skill."
        ),
      },
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(user, "someone-else/pdf-tools");

    const preview = await screen.findByRole("region", { name: "pdf-tools" });
    expect(
      within(preview).getByText(
        "Your Library already has a Skill named pdf-tools from acme/pdf-tools. Remove that Skill from your Library first if you want to install this one instead."
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Install|Add to Library/ })
    ).not.toBeInTheDocument();
  });

  it("marks Skills in a multi-skill Source that are already in the Library or blocked by a name conflict, and won't let the user pick them", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    sandbox.github.publish("someone-else/release-notes", {
      files: { "SKILL.md": releaseNotesSkill },
    });
    const engine = sandbox.launchEngine();
    for (const link of [
      "https://github.com/acme/skills/tree/main/skills/pdf-tools",
      "someone-else/release-notes",
    ]) {
      const { skills } = await engine.previewSource(link);
      await engine.installSkills(
        skills.map(({ source }) => ({ source, targetIds: [] }))
      );
    }
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(user, "acme/skills");

    await screen.findByRole("group", { name: /^Skills in / });
    const pdfTools = skillChoice("pdf-tools");
    expect(within(pdfTools).getByRole("checkbox")).toBeDisabled();
    expect(
      within(pdfTools).getByText("Already in your Library")
    ).toBeInTheDocument();
    const releaseNotes = skillChoice("release-notes");
    expect(within(releaseNotes).getByRole("checkbox")).toBeDisabled();
    expect(
      within(releaseNotes).getByText(
        /already has a Skill named release-notes from someone-else\/release-notes\. Remove that Skill/
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Install|Add to Library/ })
    ).not.toBeInTheDocument();
  });
});

function factsIn(region: HTMLElement): Record<string, string> {
  const definitions = within(region).getAllByRole("definition");
  return Object.fromEntries(
    within(region)
      .getAllByRole("term")
      .map((term, index) => [
        term.textContent?.trim() ?? "",
        definitions[index]?.textContent?.trim() ?? "",
      ])
  );
}
