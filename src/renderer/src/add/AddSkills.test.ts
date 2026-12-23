import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import type { CoreEngine } from "../../../core/api";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  collectionFiles,
  pdfToolsFiles,
  skillMarkdown,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import {
  expectToast,
  findAddButton,
  findPlace,
  findSkillRow,
  findSkills,
  openSkill,
  openTool,
  tab,
  waitForSwitch,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();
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

function checkbox(name: string) {
  return screen.getByRole("checkbox", { name });
}

function repositoryField() {
  return screen.getByRole("textbox", { name: "GitHub repository" });
}

async function find(repository: string, engine?: CoreEngine) {
  const user = userEvent.setup();
  renderLoadout(engine ?? sandbox.launchEngine());
  await findSkills(user, repository);
  return user;
}

async function toolsWith(skillName: string) {
  const skills = await sandbox.launchEngine().listLibrarySkills();
  return skills
    .find(({ name }) => name === skillName)
    ?.activeTargets.map(({ id }) => id)
    .toSorted();
}

describe("finding Skills in a repository", () => {
  it.each([
    ["invalid input", "not a link", /enter a GitHub repository link/i],
    ["offline", "acme/tools", /check your internet connection/i],
    ["rate limit", "acme/tools", /rate limit.*wait a while/i],
  ] as const)("explains %s", async (failure, repository, reason) => {
    if (failure === "offline") await sandbox.github.close();
    if (failure === "rate limit") sandbox.github.simulateRateLimit();
    await find(repository);
    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
    expect(repositoryField()).toHaveValue(repository);
  });

  it("doesn't suggest signing in where that isn't possible", async () => {
    sandbox.account.secretStore.isAvailable = async () => false;
    const user = await find("acme/missing");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout can’t see acme/missing. Check the spelling. Signing in to GitHub isn’t available on this computer, so only public repositories work."
    );
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
    sandbox.github.simulateRateLimit();
    await user.type(repositoryField(), "{Enter}");
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/rate limit/i)
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent(/sign in/i);
  });

  it("returns to the field after a failure and forgets it once corrected", async () => {
    sandbox.github.publish("acme/tools", { files: pdfToolsFiles });
    const user = await find("https://github.com/acme/tool");
    const problem = await screen.findByRole("alert");
    const field = repositoryField();
    expect(problem).toHaveTextContent("Loadout can’t see acme/tool.");
    expect(field).toHaveAccessibleDescription(/check the spelling/);
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveFocus();
    await user.keyboard("{End}s");
    expect(problem).not.toBeInTheDocument();
    expect(field).not.toHaveAttribute("aria-invalid");
    expect(field).not.toHaveAttribute("aria-describedby");
    await user.keyboard("{Enter}");
    expect(
      await screen.findByRole("heading", { name: "1 new Skill" })
    ).toBeVisible();
    expect(field).toHaveFocus();
  });

  it("searches once at a time and announces what it found", async () => {
    sandbox.github.publish("acme/tools", {
      files: collectionFiles(["alpha", "beta"]),
    });
    const engine = sandbox.launchEngine();
    const pending = gate();
    const previewSource = vi.fn<typeof engine.previewSource>(async (source) => {
      await pending.waiting;
      return engine.previewSource(source);
    });
    renderLoadout({ ...engine, previewSource });
    await screen.findByRole("heading", { name: "Set up Loadout" });
    const messages = observeAnnouncements();
    const user = userEvent.setup();
    await findSkills(user, "acme/missing");
    const button = await screen.findByRole("button", { name: "Finding…" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    await user.click(button);
    expect(previewSource).toHaveBeenCalledTimes(1);
    pending.release();
    await screen.findByRole("alert");
    await user.clear(repositoryField());
    await user.type(repositoryField(), "acme/tools{Enter}");
    await screen.findByRole("heading", { name: "2 new Skills" });
    await vi.waitFor(() =>
      expect(messages).toEqual([
        "Looking for Skills…",
        "Looking for Skills…",
        "Found 2 new Skills.",
      ])
    );
  });

  it("never shows one repository's Skills as another's", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const engine = sandbox.launchEngine();
    const slow = gate();
    let hold = true;
    const user = await find("acme/skills", {
      ...engine,
      async previewSource(source) {
        if (hold) await slow.waiting;
        return engine.previewSource(source);
      },
    });
    // The user moved on before it was found.
    await user.clear(repositoryField());
    await user.type(repositoryField(), "studio/other");
    slow.release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("list", { name: "New Skills" })).toBeNull();
    expect(screen.getByRole("button", { name: "Find Skills" })).toBeEnabled();

    hold = false;
    await user.clear(repositoryField());
    await user.type(repositoryField(), "acme/skills{Enter}");
    expect(
      await screen.findByRole("heading", { name: "2 new Skills" })
    ).toBeVisible();
    // Typing something else keeps the user's place, and says whose they are.
    await user.click(checkbox("pdf-tools"));
    await user.type(repositoryField(), "-more");
    expect(
      screen.getByRole("heading", { name: "2 new Skills in acme/skills" })
    ).toBeVisible();
    expect(checkbox("pdf-tools")).toBeChecked();
  });

  it("explains a repository whose only Skill can't be used", async () => {
    sandbox.github.publish("acme/notes", {
      files: { "SKILL.md": skillMarkdown("name: notes") },
    });
    await find("acme/notes");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't find Skills there: SKILL.md frontmatter needs a description."
    );
  });

  it("looks only in a linked folder, and only on the default branch", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = await find(
      "https://github.com/acme/skills/tree/main/skills/pdf-tools"
    );
    const pdf = within(
      await screen.findByRole("listitem", { name: "pdf-tools" })
    );
    expect(
      screen.queryByRole("checkbox", { name: "release-notes" })
    ).toBeNull();
    await user.click(pdf.getByRole("button", { name: "2 files in pdf-tools" }));
    expect(
      pdf.getByText("skills/pdf-tools", { selector: "code" })
    ).toBeVisible();
    expect(pdf.getByText("main", { selector: "code" })).toBeVisible();

    await user.clear(repositoryField());
    await user.type(
      repositoryField(),
      "https://github.com/acme/skills/tree/v1.0/skills/pdf-tools{Enter}"
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout only installs Skills from acme/skills's default branch (main)."
    );
  });
});

describe("choosing what to add", () => {
  it("ticks nothing and shows what each Skill is and holds", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = await find("https://github.com/acme/skills");
    await screen.findByRole("heading", { name: "2 new Skills" });
    expect(screen.queryByRole("checkbox", { checked: true })).toBeNull();
    const add = screen.getByRole("button", { name: "Add Skills" });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription(
      "Tick the Skills you want and the tools that should get them."
    );
    const pdf = within(screen.getByRole("listitem", { name: "pdf-tools" }));
    expect(pdf.getByText("Fill in and merge PDF forms.")).toBeVisible();
    expect(pdf.queryByText(/AI tools may run/)).toBeNull();
    const files = pdf.getByRole("button", { name: "2 files in pdf-tools" });
    expect(files).toHaveAttribute("aria-expanded", "false");
    await user.click(files);
    expect(
      within(pdf.getByRole("list", { name: "Files" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent.trim())
    ).toEqual(["SKILL.md", "reference/forms.md"]);
    await user.click(files);
    expect(pdf.getByText("reference/forms.md")).not.toBeVisible();
    // Said before it can be chosen, not after.
    expect(checkbox("release-notes")).toHaveAccessibleDescription(
      "Drafts release notes from merged pull requests. AI tools may run its 1 script. Only add Skills you trust."
    );
    expect(screen.queryByRole("checkbox", { checked: true })).toBeNull();
  });

  it("treats a Skill named after something in JavaScript like any other", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.seedTargetFolder("cursor", "constructor", {
      "SKILL.md": "my own Skill",
    });
    sandbox.github.publish("acme/skills", {
      files: collectionFiles(["alpha", "constructor"]),
    });
    const user = await find("acme/skills");
    const skill = await screen.findByRole("checkbox", { name: "constructor" });
    expect(skill).not.toBeChecked();
    expect(screen.getByText("0 selected")).toBeVisible();
    await user.click(skill);
    await user.click(checkbox("Cursor"));
    await user.click(await screen.findByRole("radio", { name: "Keep it" }));
    await user.click(await findAddButton("Add 1 Skill"));
    await findSkillRow("constructor");
    // The AI tool's own version still waits for a real answer.
    await openTool(user, "Cursor");
    await user.click(screen.getByRole("radio", { name: /^Every Skill/ }));
    await user.click(screen.getByRole("button", { name: "Turn on 1 Skill" }));
    const notice = within(
      await screen.findByRole("region", { name: /its own version of 1 Skill/ })
    );
    expect(notice.queryByRole("button")).toBeNull();
  });

  it("adds only the ticked Skills to only the ticked AI tools", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = await find("acme/skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "release-notes" })
    );
    expect(
      screen.getByText(
        "It goes in your Library only. You can turn it on later."
      )
    ).toBeVisible();
    await user.click(checkbox("Claude Code"));
    expect(
      screen.getByText("It’ll be on in Claude Code. Cursor won’t get it.")
    ).toBeVisible();
    expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([]);
    await user.click(await findAddButton("Add 1 Skill"));

    await expectToast("Added release-notes to your Library.");
    expect(await findSkillRow("release-notes")).toHaveTextContent(
      "Claude Code"
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(await toolsWith("release-notes")).toEqual(["claude-code"]);
    const page = within(await openSkill(user, "release-notes"));
    expect(
      page.getByRole("link", { name: /^acme\/skills on GitHub/ })
    ).toHaveAttribute(
      "href",
      "https://github.com/acme/skills/tree/main/skills/release-notes"
    );
  });

  it("ticks everything at once and counts each change aloud", async () => {
    await sandbox.enableTargets("claude-code", "cursor", "codex");
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = await find("acme/skills");
    const skills = await screen.findByRole("checkbox", {
      name: "Select all new Skills",
    });
    const messages = observeAnnouncements();
    await user.click(checkbox("pdf-tools"));
    expect(skills).toBePartiallyChecked();
    await user.click(skills);
    expect(checkbox("release-notes")).toBeChecked();
    expect(screen.getByText("2 selected")).toBeVisible();
    await user.click(skills);
    expect(checkbox("pdf-tools")).not.toBeChecked();
    await vi.waitFor(() =>
      expect(messages).toEqual([
        "1 Skill selected.",
        "2 Skills selected.",
        "0 Skills selected.",
      ])
    );
    await user.click(skills);
    const tools = checkbox("Select all AI tools");
    await user.click(tools);
    for (const name of ["Claude Code", "Cursor", "OpenAI Codex"])
      expect(checkbox(name)).toBeChecked();
    await user.click(checkbox("Cursor"));
    expect(tools).toBePartiallyChecked();
    expect(
      screen.getByText("Cursor can already use OpenAI Codex’s copy.")
    ).toBeVisible();
    await user.click(await findAddButton("Add 2 Skills"));
    await expectToast("Added 2 Skills to your Library.");
    expect(await toolsWith("pdf-tools")).toEqual(["claude-code", "codex"]);
  });

  it("keeps Skills in the Library only when no AI tool is managed", async () => {
    await sandbox.installAiTool("cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = await find("acme/pdf-tools");
    expect(
      await screen.findByText(
        "Loadout isn’t managing any AI tools yet, so these go in your Library only."
      )
    ).toBeVisible();
    await user.click(checkbox("pdf-tools"));
    await user.click(await findAddButton("Add 1 Skill"));
    expect(await findSkillRow("pdf-tools")).toHaveTextContent("Not in use");
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    expect(await filesIn(sandbox.homeDir)).toEqual({});
  });

  it("lets the user turn on an AI tool in Settings and come back to the same choices", async () => {
    await sandbox.installAiTool("cursor");
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = await find("acme/skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "pdf-tools" })
    );
    await user.click(screen.getByRole("button", { name: "Choose AI tools" }));
    expect(screen.getByRole("heading", { name: "AI tools" })).toHaveFocus();
    await user.click(
      screen.getByRole("switch", { name: "Manage Skills for Cursor" })
    );
    await waitForSwitch("Manage Skills for Cursor", "on");
    await user.click(tab("Library"));
    expect(checkbox("pdf-tools")).toBeChecked();
    expect(checkbox("release-notes")).not.toBeChecked();
    expect(checkbox("Cursor")).not.toBeChecked();
    await user.click(checkbox("Cursor"));
    await user.click(await findAddButton());
    await findSkillRow("pdf-tools");
    expect(await toolsWith("pdf-tools")).toEqual(["cursor"]);
  });

  it("keeps an unfinished page while the user chooses Skills for an AI tool", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = await find("acme/skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "pdf-tools" })
    );
    await user.click(tab("Settings"));
    await user.click(
      screen.getByRole("button", { name: "Choose Skills for Cursor" })
    );
    await user.click(
      screen.getByRole("radio", { name: /^Only the Skills I pick/ })
    );
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "Add Skills" }));
    expect(repositoryField()).toHaveValue("acme/skills");
    expect(checkbox("pdf-tools")).toBeChecked();
    expect(document.title).toBe("Add Skills — Loadout");

    // Going back is how the user drops it.
    await user.click(screen.getByRole("button", { name: "Cursor" }));
    await user.click(screen.getByRole("button", { name: "Add Skills" }));
    expect(repositoryField()).toHaveValue("");
    expect(repositoryField()).toHaveFocus();
  });

  it("offers only what isn't in the Library and explains the rest", async () => {
    sandbox.github.publish("acme/skills", {
      files: {
        ...acmeSkillsFiles,
        "skills/broken/SKILL.md": skillMarkdown("name: broken"),
        "skills/slides/SKILL.md": slidesFiles["SKILL.md"],
      },
    });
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
    const user = await find("acme/skills");
    await screen.findByRole("heading", { name: "1 new Skill" });
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    await user.click(screen.getByText("1 already in your Library"));
    expect(screen.getByText("pdf-tools", { selector: "p" })).toBeVisible();
    expect(screen.getByText("1 Skill you can’t add")).toBeVisible();
    expect(
      screen.getByText(
        /already has a Skill named release-notes from someone-else\/release-notes\. Remove that Skill/
      )
    ).toBeVisible();
    await user.click(screen.getByText("1 folder Loadout can’t use"));
    expect(
      screen.getByText(/SKILL.md frontmatter needs a description/)
    ).toHaveTextContent("skills/broken");
  });

  it("offers nothing to add from a repository the user already has", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    await find("acme/pdf-tools");
    expect(
      await screen.findByRole("heading", { name: "No new Skills" })
    ).toBeVisible();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Add/ })).toBeNull();
  });

  it("asks which folder to use when several share a Skill's name", async () => {
    await sandbox.enableTargets("claude-code");
    sandbox.github.publish("acme/skills", {
      files: {
        "stable/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
        "beta/pdf-tools/SKILL.md": skillMarkdown(
          "name: pdf-tools\ndescription: Experimental PDF tools."
        ),
        "beta/pdf-tools/scripts/check.sh": "echo check",
        "slides/SKILL.md": slidesFiles["SKILL.md"],
      },
    });
    const user = await find("acme/skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "Select all new Skills" })
    );
    await user.click(checkbox("Claude Code"));
    const folders = within(
      screen.getByRole("radiogroup", { name: "Folder for pdf-tools" })
    );
    expect(folders.queryByRole("radio", { checked: true })).toBeNull();
    const add = screen.getByRole("button", { name: "Add 2 Skills" });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription(
      "First choose which folder to use for pdf-tools."
    );
    await user.click(folders.getByRole("radio", { name: "stable/pdf-tools" }));
    expect(screen.getByText("Fill in and merge PDF forms.")).toBeVisible();
    await user.click(folders.getByRole("radio", { name: "beta/pdf-tools" }));
    expect(screen.getByText("Experimental PDF tools.")).toBeVisible();
    expect(screen.getByText(/AI tools may run its 1 script/)).toBeVisible();
    // Ticking the rest again keeps the folder.
    await user.click(checkbox("slides"));
    await user.click(checkbox("Select all new Skills"));
    expect(
      folders.getByRole("radio", { name: "beta/pdf-tools" })
    ).toBeChecked();
    await user.click(await findAddButton("Add 2 Skills"));
    await expectToast("Added 2 Skills to your Library.");
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual({
      "SKILL.md": skillMarkdown(
        "name: pdf-tools\ndescription: Experimental PDF tools."
      ),
      "scripts/check.sh": "echo check",
    });
  });

  it("goes back to where the user came from, search included", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await openTool(user, "Cursor");
    await user.type(screen.getByRole("searchbox"), "forms");
    await user.click(screen.getByRole("button", { name: "Add Skills" }));
    expect(screen.queryByRole("searchbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cursor" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Cursor"
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(screen.getByRole("searchbox")).toHaveValue("forms");

    // What was just added is always on screen.
    await findSkills(user, "acme/slides");
    await user.click(await screen.findByRole("checkbox", { name: "slides" }));
    await user.click(await findAddButton());
    expect(await findSkillRow("slides")).toBeVisible();
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(await findPlace("All Skills")).toHaveAttribute(
      "aria-current",
      "page"
    );
  });
});

describe("AI tools the user has already answered for", () => {
  it("ticks the ones that get everything from here and says why", async () => {
    await sandbox.enableTargets("claude-code", "cursor", "codex");
    const engine = sandbox.launchEngine();
    await engine.chooseTargetSkills("claude-code", { kind: "every" });
    await engine.chooseTargetSkills("cursor", { kind: "picked" });
    await engine.chooseTargetSkills("codex", {
      kind: "repositories",
      repositories: ["acme/pdf-tools"],
    });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    const user = await find("acme/pdf-tools", engine);
    const claude = await screen.findByRole("checkbox", { name: "Claude Code" });
    expect(claude).toBeChecked();
    expect(claude).toHaveAccessibleDescription(
      "Ticked because it gets every new Skill."
    );
    expect(checkbox("OpenAI Codex")).toBeChecked();
    expect(checkbox("OpenAI Codex")).toHaveAccessibleDescription(
      "Ticked because it gets new Skills from here. Cursor can already use OpenAI Codex’s copy."
    );
    expect(checkbox("Cursor")).not.toBeChecked();
    expect(checkbox("Cursor")).not.toHaveAccessibleDescription();
    await user.click(claude);
    expect(claude).toHaveAccessibleDescription("Left out this time.");

    await user.clear(repositoryField());
    await user.type(repositoryField(), "acme/slides{Enter}");
    await screen.findByRole("checkbox", { name: "slides" });
    expect(checkbox("Claude Code")).toBeChecked();
    expect(checkbox("OpenAI Codex")).not.toBeChecked();
  });

  it("follows an answer changed meanwhile, but keeps ticks made by hand under the old one", async () => {
    await sandbox.enableTargets("claude-code", "cursor", "codex");
    await sandbox.installAiTool("github-copilot");
    const engine = sandbox.launchEngine();
    await engine.chooseTargetSkills("claude-code", { kind: "every" });
    await engine.chooseTargetSkills("codex", { kind: "every" });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = await find("acme/pdf-tools", engine);
    await user.click(
      await screen.findByRole("checkbox", { name: "Claude Code" })
    );
    expect(checkbox("OpenAI Codex")).toBeChecked();

    await engine.chooseTargetSkills("cursor", { kind: "every" });
    await engine.chooseTargetSkills("codex", { kind: "picked" });
    await engine.setTargetEnabled("github-copilot", true);
    await fireEvent.focus(window);
    expect(
      await screen.findByRole("checkbox", { name: "GitHub Copilot" })
    ).not.toBeChecked();
    expect(checkbox("Cursor")).toBeChecked();
    expect(checkbox("OpenAI Codex")).not.toBeChecked();
    expect(checkbox("Claude Code")).not.toBeChecked();
  });

  it("says who else can use a copy, even AI tools Loadout doesn't manage", async () => {
    await sandbox.enableTargets("codex");
    await sandbox.installAiTool("cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = await find("acme/pdf-tools");
    const codex = await screen.findByRole("checkbox", { name: "OpenAI Codex" });
    expect(codex).not.toHaveAccessibleDescription();
    await user.click(codex);
    const note = "Cursor can already use OpenAI Codex’s copy.";
    expect(screen.getByText(note)).toBeVisible();
    expect(codex).toHaveAccessibleDescription(note);
  });

  it("doesn't offer an AI tool that is paused", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    await find(
      "acme/pdf-tools",
      sandbox.launchEngineWithOpenCodeClash("claude-code")
    );
    expect(
      await screen.findByRole("checkbox", { name: "Cursor" })
    ).toBeVisible();
    expect(screen.queryByRole("checkbox", { name: "Claude Code" })).toBeNull();
  });

  it("moves focus on when the AI tool under it goes away", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const user = await find("acme/pdf-tools", engine);
    await user.click(
      await screen.findByRole("checkbox", { name: "pdf-tools" })
    );
    const cursor = checkbox("Cursor");
    await user.click(cursor);
    await findAddButton();
    expect(cursor).toHaveFocus();
    await engine.setTargetEnabled("cursor", false);
    await fireEvent.focus(window);
    await vi.waitFor(() => expect(cursor).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Add 1 Skill" })).toHaveFocus();
    expect(
      screen.getByText(
        "It goes in your Library only. You can turn it on later."
      )
    ).toBeVisible();
  });
});
