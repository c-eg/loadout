import { readdir } from "node:fs/promises";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, waitFor, within } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import {
  namedSkillFiles,
  collectionFiles,
  pdfToolsFiles,
  slidesFiles,
  skillMarkdown,
} from "../../../core/testing/skill-fixtures";
import {
  expandManagedSkillRow,
  expectToast,
  findManagedSkillRow,
  findSkill,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import {
  observeAnnouncements,
  politeRegion,
  waitForAnnouncer,
} from "../testing/announcements";
import { gate } from "../../../core/testing/gate";

const sandbox = useCoreSandbox();

function checkbox(name: string) {
  return screen.getByRole("checkbox", { name });
}

function listedTexts(list: HTMLElement): string[] {
  return within(list)
    .getAllByRole("listitem")
    .map((item) => item.textContent?.trim() ?? "");
}

async function findActiveTargets(skillName: string): Promise<string[]> {
  return within(await expandManagedSkillRow(skillName))
    .queryAllByRole("switch", { checked: true })
    .map(
      (targetSwitch) => targetSwitch.closest("label")?.textContent?.trim() ?? ""
    );
}

describe("Recovering from a failed GitHub lookup", () => {
  it("reports a missing repository without waiting for a slow Target read", async () => {
    const engine = sandbox.launchEngine();
    const targets = gate();
    renderLoadout({
      ...engine,
      listTargets: () => targets.waiting.then(engine.listTargets),
    });
    try {
      await findSkill(userEvent.setup(), "acme/missing");
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "acme/missing"
      );
    } finally {
      targets.release();
    }
  });

  it.each([
    ["invalid input", "not a link", /enter a GitHub repository link/i],
    ["offline", "acme/tools", /check your internet connection/i],
    ["rate limit", "acme/tools", /rate limit.*wait a while/i],
  ] as const)(
    "preserves the %s guidance without offering private access",
    async (failure, source, reason) => {
      if (failure === "offline") await sandbox.github.close();
      if (failure === "rate limit") sandbox.github.simulateRateLimit();
      renderLoadout(sandbox.launchEngine());
      await findSkill(userEvent.setup(), source);
      expect(await screen.findByRole("alert")).toHaveTextContent(reason);
      expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
    }
  );

  it("keeps rate-limit guidance usable when secure storage is unavailable", async () => {
    sandbox.account.secretStore.isAvailable = async () => false;
    sandbox.github.simulateRateLimit();
    renderLoadout(sandbox.launchEngine());
    await findSkill(userEvent.setup(), "acme/tools");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/rate limit.*wait a while/i);
    expect(alert).not.toHaveTextContent(/sign in/i);
  });

  it("keeps public lookup usable without suggesting private access when secure storage is unavailable", async () => {
    sandbox.account.secretStore.isAvailable = async () => false;
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/missing");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /acme\/missing.*check the owner and repository name.*sign-in is unavailable/i
    );
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
    expect(screen.queryByText(/sign in with GitHub in Settings/i)).toBeNull();
    sandbox.github.publish("acme/missing", { files: pdfToolsFiles });
    await user.keyboard("{Enter}");
    expect(
      await screen.findByRole("heading", { name: "pdf-tools" })
    ).toHaveFocus();
  });

  it("keeps the attempted Source focused and clears the error when correcting a typo", async () => {
    sandbox.github.publish("acme/tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(user, "https://github.com/acme/tool");
    const problem = await screen.findByRole("alert");
    const input = screen.getByRole("textbox", { name: "GitHub repository" });
    expect(problem).toHaveTextContent(/public repository at acme\/tool\./);
    expect(input).toHaveAccessibleDescription(
      /check the owner and repository name/i
    );
    expect(input).toHaveValue("https://github.com/acme/tool");
    expect(input).toHaveFocus();
    await user.keyboard("{End}s");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).not.toHaveAttribute("aria-describedby");
    await user.keyboard("{Enter}");
    expect(
      await screen.findByRole("heading", { name: "pdf-tools" })
    ).toHaveFocus();
  });
});

describe("Add Skill", () => {
  it("announces fetching and the preview count without repeating a failed fetch alert", async () => {
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    const pending = gate();
    sandbox.github.publish("acme/tools", {
      files: {
        "pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
        "slides/SKILL.md": slidesFiles["SKILL.md"],
      },
    });
    renderLoadout({
      ...engine,
      async previewSource(source) {
        await pending.waiting;
        return engine.previewSource(source);
      },
    });
    await screen.findByText("Get started with Skills");
    const messages = observeAnnouncements();
    await findSkill(user, "acme/missing");
    expect(politeRegion()).toHaveTextContent("Looking for Skills…");
    expect(
      within(screen.getByRole("main")).getByText("Looking for Skills…")
    ).toBeVisible();
    pending.release();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "public repository at acme/missing"
    );
    const input = screen.getByRole("textbox");
    await user.clear(input);
    await user.type(input, "acme/tools{Enter}");
    await screen.findByRole("group", { name: /Skills in acme/i });
    expect(messages).toEqual([
      "Looking for Skills…",
      "Looking for Skills…",
      "Found 2 Skills. Library only.",
    ]);
  });

  it("starts a reinstalled Skill collapsed without closing other rows", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await user.click(
      await screen.findByRole("button", { name: "Expand pdf-tools" })
    );
    await user.click(screen.getByRole("button", { name: "Expand slides" }));
    const pdf = await findManagedSkillRow("pdf-tools");
    await user.click(
      within(pdf).getByRole("button", {
        name: "Remove from Library — pdf-tools",
      })
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Remove from Library",
      })
    );
    await screen.findByRole("button", { name: "All 1" });

    await findSkill(user, "acme/pdf-tools");
    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );
    expect(await findManagedSkillRow("pdf-tools")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Expand pdf-tools" })
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Collapse slides" })
    ).toBeVisible();
  });

  it("keeps the filtered view on cancel and reveals a new Skill without closing open rows", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    await user.type(search, "forms");
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Filter by AI tool" }),
      "Cursor"
    );
    await expandManagedSkillRow("pdf-tools");
    await user.click(screen.getByRole("button", { name: "Add Skill" }));
    expect(screen.queryByRole("searchbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("searchbox")).toHaveValue("forms");
    expect(
      screen.getByRole("combobox", { name: "Filter by AI tool" })
    ).toHaveDisplayValue("Cursor");
    expect(
      screen.getByRole("button", { name: "Collapse pdf-tools" })
    ).toBeVisible();

    await findSkill(user, "acme/slides");
    await user.click(
      await screen.findByRole("button", { name: "Install 1 Skill" })
    );
    expect(await findManagedSkillRow("slides")).toBeVisible();
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(
      screen.getByRole("combobox", { name: "Filter by AI tool" })
    ).toHaveDisplayValue("All AI tools");
    expect(
      screen.getByRole("button", { name: "Collapse pdf-tools" })
    ).toBeVisible();
  });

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
    expect(notice).toHaveTextContent(
      "on your computer. Only install Skills from Sources you trust."
    );
    expect(
      listedTexts(within(notice).getByRole("list", { name: "Scripts" }))
    ).toEqual(["scripts/fill_form.py"]);
    expect(
      await screen.findByRole("button", { name: "Install 1 Skill" })
    ).toBeEnabled();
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
    await user.click(
      await screen.findByRole("button", { name: "Install 1 Skill" })
    );

    const installed = await expandManagedSkillRow("pdf-tools");
    await expectToast("Added pdf-tools to your Library.");
    expect(
      within(installed).getByText("Fill in and merge PDF forms.")
    ).toBeInTheDocument();
    expect(within(installed).getByText("acme/pdf-tools")).toBeInTheDocument();
    expect(
      within(installed).getByRole("switch", { name: "Claude Code — pdf-tools" })
    ).toBeChecked();
    expect(
      within(installed).getByRole("switch", { name: "Cursor — pdf-tools" })
    ).not.toBeChecked();
  });

  it("explains shared folder visibility even when the other AI tool is unselected", async () => {
    await sandbox.enableTargets("codex", "cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");
    const choices = within(
      await screen.findByRole("group", { name: "Install into" })
    );
    await user.click(choices.getByRole("checkbox", { name: "Cursor" }));
    const note =
      "Skills installed for OpenAI Codex are also visible to Cursor, GitHub Copilot, Gemini CLI, Devin / Windsurf, and OpenCode, even without separate copies.";
    expect(choices.getByText(note)).toBeVisible();
    expect(
      choices.getByRole("checkbox", { name: "OpenAI Codex" })
    ).toHaveAccessibleDescription(note);
  });

  it("clears and reselects all Targets without changing the chosen Skills", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/skills");
    const choices = within(
      await screen.findByRole("group", { name: "Install into" })
    );
    await user.click(screen.getByRole("checkbox", { name: "pdf-tools" }));
    const cursor = choices.getByRole("checkbox", { name: "Cursor" });
    await user.click(cursor);
    await user.click(
      choices.getByRole("button", { name: "Clear all AI tools" })
    );
    expect(
      choices.getByRole("button", { name: "Select all AI tools" })
    ).toHaveFocus();
    expect(choices.queryAllByRole("checkbox", { checked: true })).toHaveLength(
      0
    );
    expect(
      choices.getByRole("button", { name: "Add to Library" })
    ).toBeEnabled();

    await user.click(
      choices.getByRole("button", { name: "Select all AI tools" })
    );
    expect(choices.getAllByRole("checkbox", { checked: true })).toHaveLength(2);
    await user.click(
      await choices.findByRole("button", { name: "Install 1 Skill" })
    );
    expect(await findActiveTargets("pdf-tools")).toEqual([
      "Claude Code",
      "Cursor",
    ]);
  });

  it("explains Library only before saving a first Skill without touching any Skills Folder", async () => {
    await sandbox.installAiTool("cursor");
    await sandbox.installAiTool("claude-code");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");

    expect(
      await screen.findByRole("heading", { name: "Library only", level: 2 })
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: "pdf-tools" })).toHaveFocus();
    expect(
      screen.getByText(/will be saved in your Library only/)
    ).toHaveTextContent("1 Skill will be saved in your Library only");
    const explanation =
      "Loadout isn’t managing Skills for any AI tools. This Skill won’t be installed in an AI tool yet.";
    expect(
      screen.getByRole("button", { name: "Choose AI Tools" })
    ).toHaveAccessibleDescription(explanation);
    expect(
      screen.getByRole("button", { name: "Add to Library" })
    ).toHaveAccessibleDescription(
      `1 Skill selected · 0 AI tools ${explanation}`
    );
    await user.click(screen.getByRole("button", { name: "Add to Library" }));

    expect(
      within(await findManagedSkillRow("pdf-tools")).getByText(
        "Not active in any AI tool"
      )
    ).toBeInTheDocument();
    await expectToast("Added pdf-tools to your Library.");
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    expect(await filesIn(sandbox.homeDir)).toEqual({});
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

    const error =
      "Loadout couldn't fetch that Skill: SKILL.md frontmatter needs a description.";
    expect(await screen.findByRole("alert")).toHaveTextContent(error);
    const repository = screen.getByRole("textbox", {
      name: "GitHub repository",
    });
    expect(repository).toHaveValue("acme/notes");
    expect(repository).toHaveAttribute("aria-invalid", "true");
    expect(repository).toHaveAccessibleDescription(error);

    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    await user.clear(repository);
    await user.type(repository, "acme/pdf-tools{Enter}");
    await screen.findByRole("region", { name: "pdf-tools" });
    expect(repository).not.toHaveAttribute("aria-invalid");
    expect(repository).not.toHaveAttribute("aria-describedby");
  });

  it("keeps a valid repository unmarked if Loadout cannot read Targets", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout({
      ...sandbox.launchEngine(),
      async listTargets() {
        throw new Error("Access denied.");
      },
    });

    await findSkill(user, "acme/pdf-tools");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't load AI tools: Access denied."
    );
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
    const repository = screen.getByRole("textbox", {
      name: "GitHub repository",
    });
    expect(repository).not.toHaveAttribute("aria-invalid");
    expect(repository).not.toHaveAttribute("aria-describedby");
  });

  it("reopens the preview after a background failure so the user can deselect a conflicting Target and retry", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "notes.md": "my notes, not a Skill",
    });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");

    await user.click(
      await screen.findByRole("button", { name: "Install 1 Skill" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't install pdf-tools: Cursor already has a folder named pdf-tools"
    );
    await user.click(screen.getByRole("button", { name: "Review pdf-tools" }));
    const repository = screen.getByRole("textbox", {
      name: "GitHub repository",
    });
    expect(repository).not.toHaveAttribute("aria-invalid");
    expect(repository).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    const targetChoice = screen.getByRole("group", { name: "Install into" });
    await user.click(
      within(targetChoice).getByRole("checkbox", { name: "Cursor" })
    );
    await user.click(
      await screen.findByRole("button", { name: "Install 1 Skill" })
    );

    expect(await findActiveTargets("pdf-tools")).toEqual(["Claude Code"]);
  });

  it("keeps an existing folder by default while installing free placements", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const unmanaged = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    const engine = sandbox.launchEngine();
    const saving = gate();
    renderLoadout({
      ...engine,
      async installSkills(requests, onProgress) {
        onProgress?.({ kind: "placing" });
        await saving.waiting;
        return engine.installSkills(requests);
      },
    });
    await findSkill(user, "acme/pdf-tools");

    expect(
      await screen.findByRole("checkbox", {
        name: "Replace pdf-tools in Cursor",
      })
    ).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Review folders" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Install 1 Skill" }));
    await within(screen.getByRole("main")).findByText(
      "Saving to Library and Claude Code…"
    );
    expect(
      within(screen.getByRole("main")).getByText(
        "Saving to Library and Claude Code…"
      )
    ).toBeVisible();
    saving.release();
    expect(await findActiveTargets("pdf-tools")).toEqual(["Claude Code"]);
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
      "extra.txt": "local",
    });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");

    await user.click(
      await screen.findByRole("checkbox", {
        name: "Replace pdf-tools in Cursor",
      })
    );
    expect(
      within(screen.getByRole("main")).getByText(
        /permanently delete.*1 selected folder\./
      )
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Install and replace 1 skill" })
    );
    expect(await findActiveTargets("pdf-tools")).toEqual([
      "Claude Code",
      "Cursor",
    ]);
    expect(await filesIn(unmanaged)).toEqual(pdfToolsFiles);
    expect(
      screen.queryByRole("region", { name: "Unmanaged Skills" })
    ).not.toBeInTheDocument();
  });

  it("lets the user cancel out of Add Skill back to the Library", async () => {
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );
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
      getLibraryOverview: () => Promise.reject(new Error("permission denied")),
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't open your Library: permission denied"
    );
  });

  it("explains why when refreshing the Library fails after adding a Skill", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    let listCalls = 0;
    const user = userEvent.setup();
    renderLoadout({
      ...engine,
      getLibraryOverview: () => {
        listCalls += 1;
        return listCalls === 1
          ? engine.getLibraryOverview()
          : Promise.reject(new Error("disk read failed"));
      },
    });
    await findSkill(user, "acme/pdf-tools");

    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't open your Library: disk read failed"
    );
  });
  it("shows that the Library is empty on first launch", async () => {
    renderLoadout(sandbox.launchEngine());

    expect(
      await screen.findByRole("heading", { name: "Get started with Skills" })
    ).toBeInTheDocument();
  });

  it("lists Managed Skills with their Source and active Targets after Loadout restarts", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "cursor",
      "claude-code",
    ]);

    renderLoadout(sandbox.launchEngine());

    const installed = await expandManagedSkillRow("pdf-tools");
    expect(within(installed).getByText("acme/pdf-tools")).toBeInTheDocument();
    for (const targetName of ["Claude Code", "Cursor"]) {
      expect(
        within(installed).getByRole("switch", {
          name: `${targetName} — pdf-tools`,
        })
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

async function selectBothWithCursorCollisions() {
  const own = { "SKILL.md": "my version" };
  const pdf = await sandbox.seedTargetFolder("cursor", "pdf-tools", own);
  const notes = await sandbox.seedTargetFolder("cursor", "release-notes", own);
  sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
  const user = userEvent.setup();
  renderLoadout(sandbox.launchEngine());
  await findSkill(user, "acme/skills");
  const checklist = await screen.findByRole("group", { name: /^Skills in / });
  for (const name of ["pdf-tools", "release-notes"]) {
    await user.click(within(checklist).getByRole("checkbox", { name }));
  }
  return { user, pdf, notes, own };
}

describe("Add Skill from a multi-skill Source", () => {
  it("preserves failed installs through review and filters until explicitly dismissed", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = userEvent.setup();
    const download = gate();
    renderLoadout({
      ...sandbox.launchEngine(),
      async installSkills() {
        await download.waiting;
        throw new Error("Connection lost");
      },
    });
    await findSkill(user, "acme/skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "Select all Skills" })
    );
    await user.click(screen.getByRole("button", { name: "Add to Library" }));
    await screen.findByRole("listitem", { name: "Installing release-notes" });
    download.release();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Connection lost"
    );
    await user.type(screen.getByRole("searchbox"), "release-notes");
    expect(screen.getByText(/Connection lost/)).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Review release-notes" })
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Connection lost");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText(/Connection lost/)).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: /Dismiss failed install/ })
    );
    expect(screen.queryByText(/Connection lost/)).toBeNull();
    expect(screen.getByRole("heading", { name: "Library" })).toHaveFocus();
  });

  it("skips reserved Skills in Select all and blocks a second single-Skill install", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    sandbox.github.publish("acme/skills", {
      files: {
        ...acmeSkillsFiles,
        "skills/slides/SKILL.md": slidesFiles["SKILL.md"],
      },
    });
    const user = userEvent.setup();
    const engine = sandbox.launchEngine();
    const first = gate();
    renderLoadout({
      ...engine,
      async installSkills(requests) {
        await first.waiting;
        return engine.installSkills(requests);
      },
    });
    try {
      await findSkill(user, "acme/pdf-tools");
      await user.click(
        await screen.findByRole("button", { name: "Add to Library" })
      );
      await findSkill(user, "acme/pdf-tools");
      expect(
        await screen.findByText(/already queued or installing/i)
      ).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Add to Library" })
      ).toBeNull();
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      await findSkill(user, "acme/skills");
      await user.click(
        await screen.findByRole("checkbox", { name: "Select all Skills" })
      );
      const reserved = screen.getByRole("checkbox", { name: "pdf-tools" });
      expect(reserved).toBeDisabled();
      expect(reserved).not.toBeChecked();
      expect(screen.getByRole("checkbox", { name: "slides" })).toBeChecked();
      expect(
        screen.getByRole("checkbox", { name: "release-notes" })
      ).toBeChecked();
    } finally {
      first.release();
    }
    await expectToast("Added pdf-tools to your Library.");
  });

  it("reports a failed install without interrupting a new repository", async () => {
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    const user = userEvent.setup();
    const first = gate();
    renderLoadout({
      ...sandbox.launchEngine(),
      async installSkills() {
        await first.waiting;
        throw new Error("Connection interrupted");
      },
    });
    await findSkill(user, "acme/slides");
    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );
    await user.click(await screen.findByRole("button", { name: "Add Skill" }));
    const draft = screen.getByRole("textbox", { name: "GitHub repository" });
    await user.type(draft, "acme/docs");
    first.release();
    expect(
      await within(
        await screen.findByRole("region", { name: "Notifications" })
      ).findByText("Loadout couldn't install slides: Connection interrupted")
    ).toBeVisible();
    expect(draft).toHaveFocus();
    expect(draft).toHaveValue("acme/docs");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Review slides" }));
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    expect(
      screen.getByRole("textbox", { name: "GitHub repository" })
    ).toHaveValue("acme/slides");
  });

  it("replaces a pending Skill while a different removal confirmation stays open", async () => {
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    const engine = sandbox.launchEngine();
    const pending = gate();
    renderLoadout({
      ...engine,
      async installSkills(requests) {
        await pending.waiting;
        return engine.installSkills(requests);
      },
    });
    await findManagedSkillRow("slides");
    // The preview sees Cursor before the Library has refreshed its AI tools.
    await sandbox.enableTargets("cursor");
    await findSkill(user, "acme/pdf-tools");
    await user.click(
      await screen.findByRole("button", { name: "Install 1 Skill" })
    );
    await expandManagedSkillRow("slides");
    await user.click(
      screen.getByRole("button", { name: "Remove from Library — slides" })
    );
    const dialog = await screen.findByRole("alertdialog");
    pending.release();
    const installed = await screen.findByRole("listitem", {
      name: "pdf-tools",
      hidden: true,
    });
    expect(within(installed).getByText("1/1 AI tool")).toBeInTheDocument();
    expect(dialog).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await findManagedSkillRow("pdf-tools")).toBeVisible();
  });

  it("keeps a failed row in place when the next repository succeeds", async () => {
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    const engine = sandbox.launchEngine();
    const first = gate();
    renderLoadout({
      ...engine,
      async installSkills(requests) {
        if (requests[0]!.source.repository === "acme/slides") {
          await first.waiting;
          throw new Error("Unavailable");
        }
        return engine.installSkills(requests);
      },
    });
    for (const source of ["acme/slides", "acme/pdf-tools"]) {
      await findSkill(user, source);
      await user.click(
        await screen.findByRole("button", { name: "Add to Library" })
      );
    }
    expect(await screen.findByText("Queued")).toBeVisible();
    expect(
      screen.getByRole("listitem", { name: "Installing pdf-tools" })
    ).toHaveAccessibleDescription("Queued");
    first.release();
    const installed = await findManagedSkillRow("pdf-tools");
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveAccessibleName("Failed to install slides");
    expect(rows[1]).toBe(installed);
    expect(screen.getByRole("button", { name: "Review slides" })).toBeEnabled();
  });

  it("queues another repository and keeps a later draft intact as downloads finish", async () => {
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    const engine = sandbox.launchEngine();
    const first = gate();
    renderLoadout({
      ...engine,
      async installSkills(requests, onProgress) {
        if (requests[0]!.source.repository === "acme/slides")
          await first.waiting;
        return engine.installSkills(requests, onProgress);
      },
    });
    await findSkill(user, "acme/slides");
    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );
    await findSkill(user, "acme/pdf-tools");
    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );
    expect(await screen.findByText("Queued")).toBeVisible();
    const group = screen.getByRole("button", { name: "acme/slides 1 Skill" });
    await user.click(group);
    await user.click(screen.getByRole("button", { name: "Add Skill" }));
    const draft = screen.getByRole("textbox", { name: "GitHub repository" });
    await user.type(draft, "acme/docs");
    first.release();
    await expectToast("Added pdf-tools to your Library.");
    expect(draft).toHaveFocus();
    expect(draft).toHaveValue("acme/docs");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(group).toHaveAttribute("aria-expanded", "false");
    await user.click(group);
    await findManagedSkillRow("slides");
    await findManagedSkillRow("pdf-tools");
  });

  it("shows file progress in Library rows while another repository can be added", async () => {
    await sandbox.enableTargets("claude-code");
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    const checking = gate();
    const downloading = gate();
    const saving = gate();
    renderLoadout({
      ...engine,
      async findUnmanagedCollisions(names, targets) {
        await checking.waiting;
        return engine.findUnmanagedCollisions(names, targets);
      },
      async installSkills(requests, onProgress) {
        onProgress?.({
          kind: "downloading",
          skillIndex: 1,
          downloadedFiles: 3,
        });
        await downloading.waiting;
        onProgress?.({ kind: "placing" });
        await saving.waiting;
        return engine.installSkills(requests);
      },
    });
    await findSkill(user, "acme/skills");
    const main = within(screen.getByRole("main"));
    await user.click(
      await main.findByRole("button", { name: "Clear all AI tools" })
    );
    await user.click(await main.findByRole("checkbox", { name: "pdf-tools" }));
    await user.click(main.getByRole("checkbox", { name: "release-notes" }));
    const install = main.getByRole("button", { name: "Add to Library" });
    await user.click(install);
    expect(main.getByText("Preparing installation…")).toBeVisible();
    expect(
      main.getByText("No AI tools selected. Only your Library will change.")
    ).toBeVisible();
    checking.release();
    const bar = await main.findByRole("progressbar", {
      name: "Files downloaded for release-notes",
    });
    expect(bar).toHaveAttribute("max", "2");
    expect(bar).toHaveAttribute("value", "1");
    expect(main.getByText("Downloaded")).toBeVisible();
    expect(main.getByText("50%")).toBeVisible();
    expect(main.getByRole("button", { name: "Add Skill" })).toBeEnabled();
    expect(politeRegion()).toHaveTextContent(
      "Downloading release-notes (2 of 2)"
    );
    downloading.release();
    expect((await main.findAllByText("Saving to Library…")).length).toBe(2);
    expect(bar).not.toBeInTheDocument();
    saving.release();
    await expectToast("Added 2 Skills to your Library.");
    expect(main.queryByText("Saving to Library…")).toBeNull();
  });

  it("offers a checklist of every Skill in the Source, with previews and script notices", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(user, "https://github.com/acme/skills");

    const checklist = await screen.findByRole("group", {
      name: "Skills in acme/skills",
    });
    expect(within(checklist).getAllByRole("checkbox")).toHaveLength(3);
    for (const name of ["pdf-tools", "release-notes"]) {
      expect(
        within(checklist).getByRole("checkbox", { name })
      ).not.toBeChecked();
    }
    const pdfTools = skillChoice("pdf-tools");
    expect(
      within(pdfTools).getByText("Fill in and merge PDF forms.")
    ).toBeInTheDocument();
    const folder = within(pdfTools).getByText("skills/pdf-tools");
    expect(folder).not.toBeVisible();
    expect(within(pdfTools).queryByRole("note")).not.toBeInTheDocument();
    expect(within(pdfTools).queryByText(/AI tools may run/)).toBeNull();
    const files = within(pdfTools).getByText("2 files");
    await user.click(files);
    expect(folder).toBeVisible();
    expect(
      listedTexts(within(pdfTools).getByRole("list", { name: "Files" }))
    ).toEqual(["SKILL.md", "reference/forms.md"]);
    await user.click(files);
    expect(folder).not.toBeVisible();
    expect(checkbox("pdf-tools")).not.toBeChecked();
    const releaseNotes = within(skillChoice("release-notes"));
    const summary = releaseNotes.getByText(/AI tools may run/);
    expect(summary).toHaveTextContent(
      "AI tools may run 1 script on your computer"
    );
    expect(checkbox("release-notes")).toHaveAccessibleDescription(
      "AI tools may run 1 script on your computer"
    );
    expect(summary).toBeVisible();
    const trust = releaseNotes.getByText(
      "Only install Skills from Sources you trust."
    );
    expect(trust).not.toBeVisible();
    await user.click(summary);
    expect(trust).toBeVisible();
    const notice = releaseNotes.getByRole("note");
    expect(
      listedTexts(within(notice).getByRole("list", { name: "Scripts" }))
    ).toEqual(["scripts/collect.py"]);
    expect(releaseNotes.getByText("skills/release-notes")).not.toBeVisible();
    await user.click(summary);
    expect(trust).not.toBeVisible();
    expect(checkbox("release-notes")).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Install" })).toBeDisabled();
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
    await user.click(
      await screen.findByRole("button", { name: "Install 1 Skill" })
    );

    expect(await findActiveTargets("release-notes")).toEqual(["Claude Code"]);
    expect(
      (await sandbox.launchEngine().listLibrarySkills()).map(
        (skill) => skill.name
      )
    ).toEqual(["release-notes"]);
    const installed = await findManagedSkillRow("release-notes");
    expect(within(installed).getByText("acme/skills")).toBeInTheDocument();
    expect(
      within(installed).getByText("skills/release-notes")
    ).toBeInTheDocument();
  });

  it("allows changes after Select all and returns to the top of the Library after installation", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    sandbox.github.publish("acme/skills", {
      files: {
        ...acmeSkillsFiles,
        "skills/slides/SKILL.md": slidesFiles["SKILL.md"],
      },
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/skills");
    const checklist = await screen.findByRole("group", {
      name: /^Skills in /,
    });

    const selectAll = within(checklist).getByRole("checkbox", {
      name: "Select all Skills",
    });
    await user.click(selectAll);
    expect(
      within(checklist).getByRole("checkbox", { name: "slides" })
    ).not.toBeChecked();
    const pdf = within(checklist).getByRole("checkbox", { name: "pdf-tools" });
    expect(pdf).toBeChecked();
    expect(
      within(checklist).getByRole("checkbox", { name: "release-notes" })
    ).toBeChecked();
    await user.click(pdf);
    expect(pdf).not.toBeChecked();
    expect(selectAll).toBePartiallyChecked();
    await user.click(selectAll);
    const main = screen.getByRole("main");
    main.scrollTop = 574;
    await user.click(
      await screen.findByRole("button", { name: "Install 2 Skills" })
    );

    await expectToast("Added 2 Skills to your Library.");
    // Focus follows the first progress row as it becomes an installed Skill.
    expect(
      await screen.findByRole("button", { name: "Expand pdf-tools" })
    ).toHaveFocus();
    expect(main.scrollTop).toBe(0);
    for (const name of ["pdf-tools", "release-notes"]) {
      expect(await findActiveTargets(name)).toEqual(["Claude Code", "Cursor"]);
    }
  });

  it("updates replacement counts immediately as Skills are removed and reselected", async () => {
    await sandbox.enableTargets("claude-code");
    const names = ["one", "two", "three"];
    for (const name of names)
      await sandbox.seedTargetFolder("claude-code", name, {
        "SKILL.md": "own",
      });
    sandbox.github.publish("acme/skills", { files: collectionFiles(names) });
    const engine = sandbox.launchEngine();
    const pending = gate();
    let delay = false;
    const user = userEvent.setup();
    renderLoadout({
      ...engine,
      async findUnmanagedCollisions(skillNames, targets) {
        if (delay) await pending.waiting;
        return engine.findUnmanagedCollisions(skillNames, targets);
      },
    });
    await findSkill(user, "acme/skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "Select all Skills" })
    );
    const all = await screen.findByRole("checkbox", {
      name: "Replace all 3 existing folders",
    });
    await user.click(all);
    expect(all).toHaveAccessibleName("Replace 3 of 3 existing folders");
    const action = screen.getByRole("button", {
      name: "Install and replace 3 skills",
    });
    const one = checkbox("one");
    delay = true;
    try {
      await user.click(one);
      expect(checkbox("Replace 2 of 2 existing folders")).toBeChecked();
      expect(action).toHaveAccessibleName("Install and replace 2 skills");
      await user.click(one);
      expect(
        checkbox("Replace 2 of 3 existing folders")
      ).toBePartiallyChecked();
      expect(action).toHaveAccessibleName("Install and replace 2 skills");
      expect(within(skillChoice("one")).queryByText("Library only")).toBeNull();
      expect(
        screen.getByText("one will be saved in your Library only.")
      ).toBeVisible();
      await fireEvent.focus(window);
      await waitFor(() => expect(action).toHaveAttribute("aria-busy", "true"));
      expect(action).toHaveAccessibleName("Install and replace 2 skills");
      const two = checkbox("two");
      await user.click(two);
      expect(
        checkbox("Replace 1 of 2 existing folders")
      ).toBePartiallyChecked();
      await user.click(two);
      expect(
        checkbox("Replace 1 of 3 existing folders")
      ).toBePartiallyChecked();
      expect(
        screen.getByText("2 of 3 Skills will be saved in your Library only.")
      ).toBeVisible();
      expect(action).toHaveAttribute("aria-disabled", "true");
      expect(action).toHaveAccessibleName("Install and replace 1 skill");
    } finally {
      pending.release();
    }
    await waitFor(() => expect(action).not.toHaveAttribute("aria-disabled"));
    await user.click(action);
    await expectToast("Added 3 Skills to your Library.");
    for (const name of names)
      expect(await filesIn(sandbox.skillFolderIn("claude-code", name))).toEqual(
        name === "three" ? namedSkillFiles(name) : { "SKILL.md": "own" }
      );
  });

  it("reviews eight folders and replaces five copies of three Skills only on final confirmation", async () => {
    const targets = ["claude-code", "cursor", "codex"] as const;
    await sandbox.enableTargets(...targets, "github-copilot");
    const names = [
      "code-review",
      "teach",
      "writing-for-agents",
      "release-notes",
      "wait-what",
    ];
    const own = { "SKILL.md": "my version", "private.txt": "extra" };
    for (const target of targets)
      await sandbox.seedTargetFolder(target, "code-review", own);
    for (const target of ["claude-code", "codex"] as const)
      await sandbox.seedTargetFolder(target, "teach", own);
    for (const target of ["claude-code", "cursor"] as const)
      await sandbox.seedTargetFolder(target, "wait-what", own);
    await sandbox.seedTargetFolder("cursor", "writing-for-agents", own);
    await sandbox.seedTargetFolder("github-copilot", "teach", own);
    sandbox.github.publish("acme/team-skills", {
      files: collectionFiles(names),
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/team-skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "Select all Skills" })
    );
    await user.click(checkbox("GitHub Copilot"));
    const all = await screen.findByRole("checkbox", {
      name: "Replace all 8 existing folders",
    });
    expect(all).not.toBeChecked();
    expect(
      screen.getByText("code-review will be saved in your Library only.")
    ).toBeVisible();
    const review = screen.getByRole("button", { name: "Review folders" });
    await user.click(review);
    const dialog = within(await screen.findByRole("dialog"));
    expect(
      dialog.getByRole("heading", { name: "Choose folders to replace" })
    ).toHaveFocus();
    const announcements = observeAnnouncements();
    await user.click(checkbox("Replace all 8 folders"));
    expect(announcements).toEqual([
      "Installing will permanently delete all files in 8 selected folders.",
    ]);
    for (const tool of ["Claude Code", "Cursor", "OpenAI Codex"])
      await user.click(checkbox("code-review, replace in " + tool));
    expect(dialog.getByText("5 selected")).toBeVisible();
    expect(checkbox("Cursor, replace all")).toBePartiallyChecked();
    expect(checkbox("Cursor, replace all")).toHaveAccessibleDescription(
      "2 of 3"
    );
    expect(dialog.getAllByText("2 of 3")).toHaveLength(2);
    await user.click(dialog.getByRole("button", { name: "Done" }));
    expect(review).toHaveFocus();
    await waitForAnnouncer();
    expect(
      announcements.filter((message) => message.includes("5 selected folders"))
    ).toHaveLength(1);
    expect(checkbox("Replace 5 of 8 existing folders")).toBePartiallyChecked();
    for (const cancel of ["Cancel", "Escape"]) {
      await user.click(review);
      await user.click(checkbox("Replace all 8 folders"));
      const draft = within(screen.getByRole("dialog"));
      expect(
        draft.getAllByText("All existing folders will be kept.")[0]
      ).toBeVisible();
      if (cancel === "Cancel")
        await user.click(draft.getByRole("button", { name: cancel }));
      else await user.keyboard("{Escape}");
      expect(review).toHaveFocus();
      expect(
        checkbox("Replace 5 of 8 existing folders")
      ).toBePartiallyChecked();
    }
    expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([]);
    expect(await filesIn(sandbox.skillFolderIn("cursor", "wait-what"))).toEqual(
      own
    );
    await user.click(
      screen.getByRole("button", { name: "Install and replace 3 skills" })
    );
    await expectToast("Added 5 Skills to your Library.");
    for (const name of names) {
      expect(await filesIn(join(sandbox.dataDir, "library", name))).toEqual(
        namedSkillFiles(name)
      );
      for (const target of targets)
        expect(await filesIn(sandbox.skillFolderIn(target, name))).toEqual(
          name === "code-review" ? own : namedSkillFiles(name)
        );
    }
    expect(await filesIn(sandbox.skillsFolderOf("github-copilot"))).toEqual({
      "teach/SKILL.md": "my version",
      "teach/private.txt": "extra",
    });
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

    expect(
      await screen.findByRole("checkbox", {
        name: "Replace release-notes in Cursor",
      })
    ).not.toBeChecked();
    await user.click(
      await screen.findByRole("button", { name: "Install 2 Skills" })
    );
    expect(await findActiveTargets("pdf-tools")).toEqual([
      "Claude Code",
      "Cursor",
    ]);
    expect(await findActiveTargets("release-notes")).toEqual(["Claude Code"]);
    expect(await filesIn(unmanaged)).toEqual({ "SKILL.md": "my own version" });
  });

  it("clears mixed choices, keeps every folder and saves both Skills to the Library", async () => {
    await sandbox.enableTargets("cursor");
    const { user, pdf, notes, own } = await selectBothWithCursorCollisions();
    const review = await screen.findByRole("button", {
      name: "Review folders",
    });
    const all = screen.getByRole("checkbox", {
      name: "Replace all 2 existing folders",
    });
    await user.click(all);
    expect(
      screen.getByRole("button", { name: "Install and replace 2 skills" })
    ).toBeVisible();
    await user.click(review);
    await user.click(
      screen.getByRole("checkbox", { name: "pdf-tools, replace in Cursor" })
    );
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(all).toBePartiallyChecked();
    await user.click(all);
    expect(all).not.toBeChecked();
    await user.click(review);
    const tool = screen.getByRole("checkbox", {
      name: "Cursor, replace all",
    });
    await user.click(tool);
    await user.click(
      screen.getByRole("checkbox", { name: "pdf-tools, replace in Cursor" })
    );
    expect(tool).toBePartiallyChecked();
    await user.click(tool);
    expect(screen.getByText("0 selected")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Add to Library" }));
    await expectToast("Added 2 Skills to your Library.");
    expect(await filesIn(pdf)).toEqual(own);
    expect(await filesIn(notes)).toEqual(own);
  });

  it("returns focus to the preview when a Skill becomes unavailable before submission", async () => {
    await sandbox.enableTargets("cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");
    const install = await screen.findByRole("button", {
      name: "Install 1 Skill",
    });
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    await user.click(install);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /review the updated plan/i
    );
    expect(screen.getByRole("heading", { name: "pdf-tools" })).toHaveFocus();
    expect(await filesIn(sandbox.homeDir)).toEqual({});
  });

  it("requires confirmation again when a selected Target is disabled before submission", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    renderLoadout(engine);
    await findSkill(user, "acme/pdf-tools");
    const install = await screen.findByRole("button", {
      name: "Install 1 Skill",
    });
    await engine.setTargetEnabled("cursor", false);
    await user.click(install);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /review the updated plan/i
    );
    expect(screen.queryByRole("checkbox", { name: "Cursor" })).toBeNull();
    expect(await engine.listLibrarySkills()).toEqual([]);
    await user.click(
      await screen.findByRole("button", { name: "Install 1 Skill" })
    );
    expect(await findActiveTargets("pdf-tools")).toEqual(["Claude Code"]);
  });

  it("preserves explicit folder choices in bulk selection and forgets consent when the Source changes", async () => {
    await sandbox.enableTargets("cursor");
    const original = { "SKILL.md": "my local copy" };
    const folder = await sandbox.seedTargetFolder(
      "cursor",
      "pdf-tools",
      original
    );
    sandbox.github.publish("acme/variants", {
      files: {
        "stable/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
        "beta/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
        "slides/SKILL.md": slidesFiles["SKILL.md"],
      },
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/variants");
    const all = await screen.findByRole("checkbox", {
      name: "Select all Skills",
    });
    await user.click(all);
    const stable = screen.getByRole("radio", { name: /^stable/ });
    expect(stable).not.toBeChecked();
    await user.click(stable);
    const replacement = { name: "Replace pdf-tools in Cursor" };
    await user.click(await screen.findByRole("checkbox", replacement));
    await user.click(all);
    expect(stable).toBeChecked();
    expect(checkbox("slides")).not.toBeChecked();
    expect(await screen.findByRole("checkbox", replacement)).toBeChecked();
    await user.click(screen.getByRole("radio", { name: /^beta/ }));
    expect(await screen.findByRole("checkbox", replacement)).not.toBeChecked();
    await user.click(stable);
    expect(await screen.findByRole("checkbox", replacement)).not.toBeChecked();
    await user.click(checkbox(replacement.name));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await findSkill(user, "acme/variants");
    await user.click(await screen.findByRole("radio", { name: /^stable/ }));
    expect(await screen.findByRole("checkbox", replacement)).not.toBeChecked();
    expect(await filesIn(folder)).toEqual(original);
  });

  it("replaces every matching folder from the preview without a second prompt", async () => {
    await sandbox.enableTargets("cursor");
    const { user, pdf, notes } = await selectBothWithCursorCollisions();
    const all = await screen.findByRole("checkbox", {
      name: "Replace all 2 existing folders",
    });
    expect(screen.queryByText("Library only")).toBeNull();
    expect(
      screen.getByText(/will be saved in your Library only/)
    ).toHaveTextContent("2 Skills will be saved in your Library only");
    const messages = observeAnnouncements();
    await user.click(all);
    expect(messages).toEqual([
      "Installing will permanently delete all files in 2 selected folders.",
    ]);
    expect(screen.queryByText(/will be saved in your Library only/)).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Install and replace 2 skills" })
    );
    await expectToast("Added 2 Skills to your Library.");
    expect(await filesIn(pdf)).toEqual(pdfToolsFiles);
    expect(await filesIn(notes)).toEqual({
      "SKILL.md": releaseNotesSkill,
      "scripts/collect.py": "print('collecting')",
    });
  });

  it("ignores stale checks, retries without losing choices and forgets removed approvals", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const own = { "SKILL.md": "local" };
    await sandbox.seedTargetFolder("cursor", "pdf-tools", own);
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", own);
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const pending = gate();
    let delay = true;
    let fail = true;
    const user = userEvent.setup();
    renderLoadout({
      ...engine,
      async findUnmanagedCollisions(names, targets) {
        if (delay) {
          delay = false;
          await pending.waiting;
        } else if (fail) {
          fail = false;
          throw new Error("Read failed");
        }
        return engine.findUnmanagedCollisions(names, targets);
      },
    });
    await findSkill(user, "acme/pdf-tools");
    const action = await screen.findByRole("button", {
      name: "Checking folders…",
    });
    expect(action).toHaveAttribute("aria-disabled", "true");
    await user.click(action);
    const cursor = screen.getByRole("checkbox", { name: "Cursor" });
    await user.click(cursor);
    expect(await screen.findByRole("alert")).toHaveTextContent("Read failed");
    expect(cursor).toHaveFocus();
    expect(screen.queryByRole("button", { name: /^Install/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    const claude = { name: "Replace pdf-tools in Claude Code" };
    await user.click(await screen.findByRole("checkbox", claude));
    expect(cursor).not.toBeChecked();
    pending.release();
    await user.click(cursor);
    expect(
      await screen.findByRole("checkbox", {
        name: "Replace 1 of 2 existing folders",
      })
    ).toBePartiallyChecked();
    await user.click(screen.getByRole("checkbox", { name: "Claude Code" }));
    expect(
      await screen.findByRole("checkbox", {
        name: "Replace pdf-tools in Cursor",
      })
    ).not.toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: "Claude Code" }));
    expect(
      await screen.findByRole("checkbox", {
        name: "Replace all 2 existing folders",
      })
    ).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Add to Library" }));
    expect(await findActiveTargets("pdf-tools")).toEqual([]);
    for (const tool of ["claude-code", "cursor"] as const)
      expect(await filesIn(sandbox.skillFolderIn(tool, "pdf-tools"))).toEqual(
        own
      );
  });

  it("hands focus from a lost replacement control to Retry and back to the action", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "own",
    });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const pending = gate();
    let fail = false;
    const user = userEvent.setup();
    renderLoadout({
      ...engine,
      async findUnmanagedCollisions(names, targets) {
        if (!fail) return engine.findUnmanagedCollisions(names, targets);
        await pending.waiting;
        throw new Error("Folder read failed");
      },
    });
    await findSkill(user, "acme/pdf-tools");
    const replace = await screen.findByRole("checkbox", {
      name: "Replace pdf-tools in Cursor",
    });
    await user.click(replace);
    fail = true;
    try {
      await fireEvent.focus(window);
      await waitFor(() =>
        expect(replace).toHaveAttribute("aria-disabled", "true")
      );
      expect(replace).toHaveFocus();
    } finally {
      pending.release();
    }
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(retry).toHaveFocus();
    expect(retry).toHaveAccessibleDescription(/Folder read failed/);
    fail = false;
    await user.keyboard("{Enter}");
    expect(
      await screen.findByRole("button", { name: "Install and replace 1 skill" })
    ).toHaveFocus();
    expect(checkbox("Replace pdf-tools in Cursor")).toBeChecked();
    expect(await engine.listLibrarySkills()).toEqual([]);
  });

  it.each([true, false])(
    "hides stale placement details through a failed refresh and Retry (existing folder: %s)",
    async (existing) => {
      await sandbox.enableTargets("cursor");
      sandbox.github.publish("acme/skills", {
        files: collectionFiles(["one", "two"]),
      });
      if (existing)
        await sandbox.seedTargetFolder("cursor", "one", { "SKILL.md": "own" });
      const engine = sandbox.launchEngine();
      const user = userEvent.setup();
      const pending = gate();
      let fail = false;
      let retry = false;
      renderLoadout({
        ...engine,
        async findUnmanagedCollisions(names, targets) {
          if (fail) throw new Error("Could not read folders");
          if (retry) await pending.waiting;
          return engine.findUnmanagedCollisions(names, targets);
        },
      });
      await findSkill(user, "acme/skills");
      await user.click(
        await screen.findByRole("checkbox", { name: "Select all Skills" })
      );
      const previous = existing
        ? "one will be saved in your Library only."
        : "No matching folders found.";
      await screen.findByText(previous);
      fail = true;
      await fireEvent.focus(window);
      const retryButton = await screen.findByRole("button", { name: "Retry" });
      expect(screen.queryByText(previous)).toBeNull();
      fail = false;
      retry = true;
      try {
        await user.click(retryButton);
        expect(screen.queryByText(previous)).toBeNull();
        expect(
          screen.getByText("Checking for existing folders…")
        ).toBeVisible();
        expect(
          screen.getByRole("button", { name: "Checking folders…" })
        ).toHaveFocus();
      } finally {
        pending.release();
      }
      expect(await screen.findByText(previous)).toBeVisible();
    }
  );

  it("shows one actionable error when a changed Target needs a folder check that fails", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    let fail = false;
    renderLoadout({
      ...engine,
      async findUnmanagedCollisions(names, targets) {
        if (fail) throw new Error("Could not read folders");
        return engine.findUnmanagedCollisions(names, targets);
      },
    });
    await findSkill(user, "acme/pdf-tools");
    await screen.findByText("No matching folders found.");
    await engine.setTargetEnabled("cursor", false);
    fail = true;
    await user.click(screen.getByRole("button", { name: "Install 1 Skill" }));
    expect(await screen.findByRole("button", { name: "Retry" })).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not read folders"
    );
    expect(screen.queryByRole("checkbox", { name: "Cursor" })).toBeNull();
    expect(await engine.listLibrarySkills()).toEqual([]);
  });

  it("rechecks after a failed submission and keeps approval only for the original folder", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "own",
    });
    const engine = sandbox.launchEngine();
    let fail = false;
    const user = userEvent.setup();
    renderLoadout({
      ...engine,
      async findUnmanagedCollisions(names, targets) {
        if (fail) throw new Error("Read failed");
        return engine.findUnmanagedCollisions(names, targets);
      },
    });
    await findSkill(user, "acme/pdf-tools");
    await user.click(
      await screen.findByRole("checkbox", {
        name: "Replace pdf-tools in Cursor",
      })
    );
    const action = screen.getByRole("button", {
      name: "Install and replace 1 skill",
    });
    fail = true;
    await user.click(action);
    expect(await screen.findByRole("alert")).toHaveTextContent("Read failed");
    expect(screen.getByRole("button", { name: "Retry" })).toHaveFocus();
    fail = false;
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      "SKILL.md": "new",
    });
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("checkbox", {
        name: "Replace 1 of 2 existing folders",
      })
    ).toBePartiallyChecked();
    expect(await engine.listLibrarySkills()).toEqual([]);
  });

  it("keeps unchecked Skills ready to reselect after a changed submission", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    const names = ["one", "two", "three"];
    sandbox.github.publish("acme/skills", { files: collectionFiles(names) });
    for (const name of names)
      await sandbox.seedTargetFolder("cursor", name, { "SKILL.md": "own" });
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    const pending = gate();
    let delay = false;
    renderLoadout({
      ...engine,
      async findUnmanagedCollisions(skills, targets) {
        if (delay) await pending.waiting;
        return engine.findUnmanagedCollisions(skills, targets);
      },
    });
    await findSkill(user, "acme/skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "Select all Skills" })
    );
    const all = await screen.findByRole("checkbox", {
      name: "Replace all 3 existing folders",
    });
    await user.click(all);
    await user.click(checkbox("three"));
    await sandbox.seedTargetFolder("claude-code", "two", { "SKILL.md": "new" });
    const action = screen.getByRole("button", {
      name: "Install and replace 2 skills",
    });
    await user.click(action);
    expect(await screen.findByRole("alert")).toHaveFocus();
    expect(checkbox("Replace 2 of 3 existing folders")).toBePartiallyChecked();
    delay = true;
    try {
      await user.click(checkbox("three"));
      expect(
        checkbox("Replace 2 of 4 existing folders")
      ).toBePartiallyChecked();
      expect(action).toHaveAccessibleName("Install and replace 2 skills");
      expect(action).not.toHaveAttribute("aria-disabled");
    } finally {
      pending.release();
    }
  });

  it("keeps the open review draft on refocus and excludes a new folder when Done is pressed", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    const { user } = await selectBothWithCursorCollisions();
    await user.click(
      await screen.findByRole("button", { name: "Review folders" })
    );
    const dialog = within(screen.getByRole("dialog"));
    const all = dialog.getByRole("checkbox", { name: "Replace all 2 folders" });
    await user.click(all);
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      "SKILL.md": "new",
    });
    await fireEvent.focus(window);
    expect(all).toBeChecked();
    await user.click(dialog.getByRole("button", { name: "Done" }));
    expect(
      await screen.findByRole("checkbox", {
        name: "Replace 2 of 3 existing folders",
      })
    ).toBePartiallyChecked();
    await user.click(screen.getByRole("button", { name: "Review folders" }));
    expect(checkbox("pdf-tools, replace in Claude Code")).not.toBeChecked();
  });

  it("never extends bulk consent to a new conflict discovered at submission", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const { user, pdf, notes } = await selectBothWithCursorCollisions();
    await user.click(
      await screen.findByRole("checkbox", {
        name: "Replace all 2 existing folders",
      })
    );
    const local = { "SKILL.md": "new conflict", "local.txt": "keep me" };
    const late = await sandbox.seedTargetFolder(
      "claude-code",
      "pdf-tools",
      local
    );
    const submit = screen.getByRole("button", {
      name: "Install and replace 2 skills",
    });
    await user.click(submit);
    expect(
      await screen.findByRole("checkbox", {
        name: "Replace 2 of 3 existing folders",
      })
    ).toBePartiallyChecked();
    expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([]);
    await user.click(submit);
    await expectToast("Added 2 Skills to your Library.");
    expect(await filesIn(pdf)).toEqual(pdfToolsFiles);
    expect(await filesIn(notes)).toEqual({
      "SKILL.md": releaseNotesSkill,
      "scripts/collect.py": "print('collecting')",
    });
    expect(await filesIn(late)).toEqual(local);
  });

  it("leaves a conflict that arrives during download untouched and retries the pinned Source", async () => {
    await sandbox.enableTargets("cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");
    await screen.findByText("No matching folders found.");
    const pending = gate();
    sandbox.github.pauseResponsesUntil(pending.waiting);
    const local = { "SKILL.md": "late local Skill" };
    try {
      await user.click(screen.getByRole("button", { name: "Install 1 Skill" }));
      await screen.findByRole("listitem", { name: "Installing pdf-tools" });
      await sandbox.seedTargetFolder("cursor", "pdf-tools", local);
    } finally {
      pending.release();
    }
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "already has an Unmanaged Skill"
    );
    const folder = sandbox.skillFolderIn("cursor", "pdf-tools");
    expect(await filesIn(folder)).toEqual(local);
    sandbox.github.publish("acme/pdf-tools", { files: slidesFiles });
    await user.click(screen.getByRole("button", { name: "Review pdf-tools" }));
    expect(
      await screen.findByRole("checkbox", {
        name: "Replace pdf-tools in Cursor",
      })
    ).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Add to Library" }));
    await findManagedSkillRow("pdf-tools");
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    expect(await filesIn(folder)).toEqual(local);
  });

  it("requires fresh approval on retry after mixed choices", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      "notes.md": "not a Skill",
    });
    const { user, pdf, notes, own } = await selectBothWithCursorCollisions();
    async function resolveBoth() {
      await user.click(
        await screen.findByRole("button", { name: "Review folders" })
      );
      const replace = screen.getByRole("checkbox", {
        name: "pdf-tools, replace in Cursor",
      });
      expect(replace).not.toBeChecked();
      await user.click(replace);
      await user.click(screen.getByRole("button", { name: "Done" }));
      await user.click(
        screen.getByRole("button", { name: "Install and replace 1 skill" })
      );
    }
    await resolveBoth();
    expect(await screen.findByRole("alert")).toHaveTextContent("isn't a Skill");
    expect(await filesIn(pdf)).toEqual(own);
    await user.click(screen.getByRole("button", { name: "Review pdf-tools" }));
    await user.click(screen.getByRole("checkbox", { name: "Claude Code" }));
    await resolveBoth();
    expect(await findActiveTargets("pdf-tools")).toEqual(["Cursor"]);
    expect(await findActiveTargets("release-notes")).toEqual([]);
    expect(await filesIn(pdf)).toEqual(pdfToolsFiles);
    expect(await filesIn(notes)).toEqual(own);
  });

  it("prompts for a case-only collision exactly when the Target resolves both spellings to the same folder", async () => {
    await sandbox.enableTargets("cursor");
    const own = { "SKILL.md": "my version" };
    const folder = await sandbox.seedTargetFolder("cursor", "PDF-Tools", own);
    const skillsFolder = sandbox.skillsFolderOf("cursor");
    const sameFolder = await readdir(join(skillsFolder, "pdf-tools")).then(
      () => true,
      () => false
    );
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");
    if (sameFolder)
      await user.click(
        await screen.findByRole("checkbox", {
          name: "Replace pdf-tools in Cursor",
        })
      );
    await user.click(
      await screen.findByRole("button", {
        name: sameFolder ? "Install and replace 1 skill" : "Install 1 Skill",
      })
    );
    expect(await findActiveTargets("pdf-tools")).toEqual(["Cursor"]);
    expect((await readdir(skillsFolder)).toSorted()).toEqual(
      sameFolder ? ["pdf-tools"] : ["PDF-Tools", "pdf-tools"]
    );
    expect(await filesIn(folder)).toEqual(sameFolder ? pdfToolsFiles : own);
    expect(await filesIn(join(skillsFolder, "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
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
      name: "Folders Loadout can't install",
    });
    expect(
      within(rejected).getByRole("heading", {
        level: 2,
        name: "Folders Loadout can't install",
      })
    ).toBeVisible();
    expect(listedTexts(within(rejected).getByRole("list"))).toEqual([
      "skills/broken: SKILL.md frontmatter needs a description.",
    ]);
  });

  it("chooses or skips a folder independently for each competing Skill name", async () => {
    await sandbox.enableTargets("claude-code");
    sandbox.github.publish("acme/skills", {
      files: {
        "stable/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
        "experimental/pdf-tools/SKILL.md": skillMarkdown(
          "name: pdf-tools\ndescription: Experimental PDF tools."
        ),
        "experimental/pdf-tools/scripts/beta.py": "print('beta')",
        "experimental/pdf-tools/scripts/check.sh": "echo check",
        "draft/notes/SKILL.md": releaseNotesSkill,
        "published/notes/SKILL.md": releaseNotesSkill,
        "slides/SKILL.md": slidesFiles["SKILL.md"],
      },
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(user, "acme/skills");

    const pdf = await screen.findByRole("radiogroup", { name: "pdf-tools" });
    const notes = screen.getByRole("radiogroup", { name: "release-notes" });
    expect(pdf).toHaveAccessibleDescription(
      "Choose one folder or skip this Skill"
    );
    const stable = within(pdf).getByRole("radio", {
      name: "stable/pdf-tools (pdf-tools)",
    });
    const experimental = within(pdf).getByRole("radio", {
      name: "experimental/pdf-tools (pdf-tools)",
    });
    const published = within(notes).getByRole("radio", {
      name: "published/notes (release-notes)",
    });
    const slides = screen.getByRole("checkbox", { name: "slides" });
    const skipPdf = within(pdf).getByRole("radio", { name: "Skip pdf-tools" });
    const skipNotes = within(notes).getByRole("radio", {
      name: "Skip release-notes",
    });
    const warning = within(pdf).getByText(/AI tools may run/);
    expect(warning).toHaveTextContent(
      "AI tools may run 2 scripts on your computer"
    );
    expect(experimental).toHaveAccessibleDescription(
      "Experimental PDF tools. AI tools may run 2 scripts on your computer"
    );
    expect(stable).toHaveAccessibleDescription("Fill in and merge PDF forms.");
    await user.click(warning);
    expect(
      listedTexts(within(pdf).getByRole("list", { name: "Scripts" }))
    ).toEqual(["scripts/beta.py", "scripts/check.sh"]);
    expect(screen.getAllByRole("radio", { checked: false })).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Install" })).toBeDisabled();

    await user.click(stable);
    await user.click(published);
    await user.click(slides);
    await user.click(experimental);
    expect(stable).not.toBeChecked();
    expect(experimental).toBeChecked();
    await user.click(skipPdf);
    expect(skipPdf).toBeChecked();
    expect(experimental).not.toBeChecked();
    expect(published).toBeChecked();
    expect(slides).toBeChecked();

    await user.click(experimental);
    await user.click(skipNotes);
    expect(published).not.toBeChecked();
    expect(skipPdf).not.toBeChecked();
    expect(experimental).toBeChecked();
    await user.click(
      await screen.findByRole("button", { name: "Install 2 Skills" })
    );

    for (const name of ["pdf-tools", "slides"]) {
      expect(await findActiveTargets(name)).toEqual(["Claude Code"]);
    }
    const installed = await findManagedSkillRow("pdf-tools");
    expect(
      within(installed).getByText("Experimental PDF tools.")
    ).toBeInTheDocument();
    expect(
      within(installed).getByText("experimental/pdf-tools")
    ).toBeInTheDocument();
    expect(await filesIn(sandbox.skillsFolderOf("claude-code"))).toEqual({
      "pdf-tools/SKILL.md": skillMarkdown(
        "name: pdf-tools\ndescription: Experimental PDF tools."
      ),
      "pdf-tools/scripts/beta.py": "print('beta')",
      "pdf-tools/scripts/check.sh": "echo check",
      "slides/SKILL.md": slidesFiles["SKILL.md"],
    });
  });

  it("keeps the chosen folder and focus on a failed install, then allows retry", async () => {
    await sandbox.enableTargets("cursor");
    sandbox.github.publish("acme/collection", {
      files: {
        "beta/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
        "stable/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
        "stable/pdf-tools/reference/forms.md":
          pdfToolsFiles["reference/forms.md"],
      },
    });
    const user = userEvent.setup();
    const pending = gate();
    const engine = sandbox.launchEngine();
    let fail = true;
    renderLoadout({
      ...engine,
      async installSkills(requests) {
        if (!fail) return engine.installSkills(requests);
        await pending.waiting;
        throw new Error("Folder unavailable");
      },
    });
    await findSkill(user, "acme/collection");
    const stable = await screen.findByRole("radio", { name: /^stable\// });
    expect(screen.getByRole("heading", { name: "Add Skill" })).toBeVisible();
    expect(
      screen.queryByRole("checkbox", { name: "Select all Skills" })
    ).toBeNull();
    expect(screen.queryByText("0 of 1 selected")).toBeNull();
    expect(stable).toHaveAccessibleDescription("Fill in and merge PDF forms.");
    const files = screen.getByText("2 files");
    expect(files).toHaveAccessibleName("2 files in stable/pdf-tools");
    await user.click(files);
    expect(screen.getByText("reference/forms.md")).toBeVisible();
    await user.click(stable);
    const install = await screen.findByRole("button", {
      name: "Install 1 Skill",
    });
    await user.click(install);
    expect(
      await screen.findByRole("button", { name: "Add Skill" })
    ).toBeEnabled();
    pending.release();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Folder unavailable"
    );
    await user.click(screen.getByRole("button", { name: "Review pdf-tools" }));
    expect(
      await screen.findByRole("button", { name: "Install 1 Skill" })
    ).toHaveFocus();
    expect(screen.getByRole("radio", { name: /^stable\// })).toBeChecked();
    await user.click(screen.getByText("2 files"));
    expect(screen.getByText("reference/forms.md")).toBeVisible();
    screen.getByRole("button", { name: "Install 1 Skill" }).focus();
    fail = false;
    await user.keyboard("{Enter}");
    expect(await expandManagedSkillRow("pdf-tools")).toHaveTextContent(
      "stable/pdf-tools"
    );
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
  });

  it("summarises the selected Skills and Targets and announces each count change once", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    sandbox.github.publish("acme/collection", {
      files: {
        "beta/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
        "stable/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
        "slides/SKILL.md": slidesFiles["SKILL.md"],
      },
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/collection");
    const main = within(screen.getByRole("main"));
    const action = await main.findByRole("button", { name: "Install" });
    expect(politeRegion()).toHaveTextContent("Found 2 Skills in 3 folders.");
    expect(action).toBeDisabled();
    expect(action).toHaveAccessibleDescription(
      "0 Skills selected · 2 AI tools"
    );
    const messages = observeAnnouncements();
    await user.click(main.getByRole("radio", { name: /^beta\// }));
    await user.click(main.getByRole("radio", { name: /^stable\// }));
    expect(action).toBeEnabled();
    expect(await main.findByRole("button", { name: "Install 1 Skill" })).toBe(
      action
    );
    await user.click(main.getByRole("checkbox", { name: "Cursor" }));
    const slides = main.getByRole("checkbox", { name: "slides" });
    await user.click(slides);
    expect(await main.findByRole("button", { name: "Install 2 Skills" })).toBe(
      action
    );
    expect(
      main.getByText(/will also be saved in your Library/)
    ).toHaveTextContent("2 Skills will also be saved in your Library");
    await user.click(main.getByRole("checkbox", { name: "Claude Code" }));
    expect(main.getByText(/will be saved in your Library only/)).toBeVisible();
    expect(action).toHaveAccessibleName("Add to Library");
    expect(action).toBeEnabled();
    await user.click(main.getByRole("radio", { name: "Skip pdf-tools" }));
    await user.click(slides);
    expect(action).toBeDisabled();
    expect(action).toHaveAccessibleDescription(
      "0 Skills selected · 0 AI tools"
    );
    expect(main.getByText("Select a Skill above to continue")).toBeVisible();
    expect(messages).toEqual([
      "1 Skill selected · 2 AI tools",
      "1 Skill selected · 1 AI tool",
      "2 Skills selected · 1 AI tool",
      "2 Skills selected · 0 AI tools",
      "1 Skill selected · 0 AI tools",
      "0 Skills selected · 0 AI tools",
    ]);
  });

  it("shows Library statuses for each folder in a duplicate-name group when one folder is already installed", async () => {
    sandbox.github.publish("acme/skills", {
      files: {
        "stable/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
        "experimental/pdf-tools/SKILL.md": skillMarkdown(
          "name: pdf-tools\ndescription: Experimental PDF tools."
        ),
      },
    });
    const engine = sandbox.launchEngine();
    const { skills } = await engine.previewSource(
      "https://github.com/acme/skills/tree/main/stable/pdf-tools"
    );
    await engine.installSkills(
      skills.map(({ source }) => ({ source, targetIds: [] }))
    );
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(user, "acme/skills");

    await screen.findByRole("group", { name: /^Skills in / });
    const group = skillChoice("pdf-tools");
    expect(within(group).queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(within(group).queryByText("Skip pdf-tools")).not.toBeInTheDocument();
    const stable = within(group).getByRole("listitem", {
      name: "stable/pdf-tools",
    });
    expect(within(stable).getByRole("checkbox")).toBeDisabled();
    expect(within(stable).getByRole("checkbox")).not.toHaveAttribute(
      "aria-describedby"
    );
    expect(
      within(stable).getByText("Already in your Library")
    ).toBeInTheDocument();
    const experimental = within(group).getByRole("listitem", {
      name: "experimental/pdf-tools",
    });
    expect(within(experimental).getByRole("checkbox")).toBeDisabled();
    expect(
      within(experimental).getByText(
        /already has a Skill named pdf-tools from the stable\/pdf-tools folder of acme\/skills/
      )
    ).toBeInTheDocument();
  });
});

describe("Add Skill from a folder link on the default branch", () => {
  it("marks the linked folder as code in both the Source facts and the checklist", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    renderLoadout(sandbox.launchEngine());
    await findSkill(
      userEvent.setup(),
      "https://github.com/acme/skills/tree/main/skills"
    );

    await screen.findByRole("group", {
      name: "Skills in the skills folder of acme/skills",
    });
    expect(screen.getAllByText("skills", { selector: "code" })).toHaveLength(2);
  });

  it("previews only the Skill in a linked folder, with the repository's default branch", async () => {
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

  it("shows repository and folder separately in the Library after installing a folder Skill", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(
      user,
      "https://github.com/acme/skills/tree/main/skills/pdf-tools"
    );
    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );

    const installed = await expandManagedSkillRow("pdf-tools");
    expect(within(installed).getByText("acme/skills")).toBeInTheDocument();
    expect(within(installed).getByText("skills/pdf-tools")).toBeInTheDocument();
    expect(
      within(installed).getByRole("link", {
        name: "pdf-tools (opens in browser)",
      })
    ).toHaveAttribute(
      "href",
      "https://github.com/acme/skills/tree/main/skills/pdf-tools"
    );
  });

  it("explains that only the default branch is supported when given a tag or non-default branch link", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await findSkill(
      user,
      "https://github.com/acme/skills/tree/v1.0/skills/pdf-tools"
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout only installs Skills from acme/skills's default branch (main)."
    );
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
      screen.queryByRole("button", {
        name: /Install|Add to Library|Select all/,
      })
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
