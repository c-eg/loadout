import { readdir } from "node:fs/promises";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, waitFor, within } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import type { CoreEngine } from "../../../core/api";
import {
  useCoreSandbox,
  type SandboxTargetId,
} from "../../../core/testing/core-sandbox";
import { filesIn, removePath } from "../../../core/testing/folder-files";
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
  reviewInstallation,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import { observeAnnouncements, politeRegion } from "../testing/announcements";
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

function rowNames() {
  return screen
    .getAllByRole("listitem")
    .map((row) => row.getAttribute("aria-label"));
}

// Install fails because the folder appears after the final check.
function engineWithLateFolder(targetId: SandboxTargetId): CoreEngine {
  const engine = sandbox.launchEngine();
  return {
    ...engine,
    async installSkills(requests, onProgress) {
      await sandbox.seedTargetFolder(targetId, "pdf-tools", {
        "notes.md": "my notes, not a Skill",
      });
      return engine.installSkills(requests, onProgress);
    },
  };
}

// Reopening a failed install reads the AI tools and their folders again. Going
// to Review before that settles starts another read, and Loadout ignores presses
// while it looks at folders.
function watchReads(engine: CoreEngine) {
  let reading = 0;
  function watched<Args extends unknown[], Result>(
    read: (...args: Args) => Promise<Result>
  ) {
    return async (...args: Args) => {
      reading++;
      try {
        return await read(...args);
      } finally {
        reading--;
      }
    };
  }
  return {
    engine: {
      ...engine,
      listTargets: watched(engine.listTargets),
      findPlacementConflicts: watched(engine.findPlacementConflicts),
    },
    settled: () => waitFor(() => expect(reading).toBe(0)),
  };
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
      await screen.findByRole("heading", { name: "Choose Skills and AI tools" })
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
      await screen.findByRole("heading", { name: "Choose Skills and AI tools" })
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
    await reviewInstallation(user);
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
    await reviewInstallation(user);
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
    await reviewInstallation(user);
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

    expect(
      await screen.findByRole("heading", { name: "Choose Skills and AI tools" })
    ).toHaveFocus();
    const targetChoice = screen.getByRole("group", {
      name: "Install copies in",
    });
    expect(
      within(targetChoice).getByRole("checkbox", { name: "Claude Code" })
    ).toBeChecked();
    await user.click(
      within(targetChoice).getByRole("checkbox", { name: "Cursor" })
    );
    await reviewInstallation(user);
    expect(
      screen.getByRole("heading", { name: "Ready to install" })
    ).toHaveFocus();
    expect(screen.getByText("1 Skill · 1 AI tool")).toBeVisible();
    const plan = within(
      screen.getByRole("region", { name: "Installation plan" })
    );
    expect(plan.getByText("Claude Code")).toBeVisible();
    expect(plan.queryByText("Cursor")).toBeNull();
    await user.click(screen.getByText("View selected Skills"));
    expect(screen.getByText("pdf-tools")).toBeVisible();
    expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([]);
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

  it("starts with the AI tools whose saved answer covers the repository and says why", async () => {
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
    const user = userEvent.setup();
    renderLoadout(engine);

    await findSkill(user, "acme/pdf-tools");
    expect(
      await screen.findByText(
        "Claude Code and OpenAI Codex get new Skills from acme/pdf-tools. Deselect one to leave it out this time."
      )
    ).toBeVisible();
    expect(checkbox("Claude Code")).toBeChecked();
    expect(checkbox("OpenAI Codex")).toBeChecked();
    expect(checkbox("Cursor")).not.toBeChecked();
    await user.click(checkbox("Claude Code"));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await findSkill(user, "acme/slides");
    expect(
      await screen.findByText(
        "Claude Code gets new Skills from acme/slides. Deselect it to leave it out this time."
      )
    ).toBeVisible();
    expect(checkbox("Claude Code")).toBeChecked();
    expect(checkbox("OpenAI Codex")).not.toBeChecked();
    expect(checkbox("Cursor")).not.toBeChecked();
  });

  it("selects an AI tool set up while adding only if its answer covers the repository", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installAiTool("cursor");
    await sandbox.installAiTool("codex");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");
    await user.click(
      await screen.findByRole("checkbox", { name: "Claude Code" })
    );

    const elsewhere = sandbox.launchEngine();
    await elsewhere.setTargetEnabled("cursor", true);
    await elsewhere.setTargetEnabled("codex", true);
    await elsewhere.chooseTargetSkills("codex", { kind: "every" });
    await fireEvent.focus(window);

    expect(
      await screen.findByRole("checkbox", { name: "OpenAI Codex" })
    ).toBeChecked();
    expect(checkbox("Cursor")).not.toBeChecked();
    expect(checkbox("Claude Code")).not.toBeChecked();
  });

  it("follows an answer changed in AI Tools while adding, but not an unchanged one", async () => {
    await sandbox.enableTargets("claude-code", "cursor", "codex");
    const engine = sandbox.launchEngine();
    await engine.chooseTargetSkills("claude-code", { kind: "every" });
    await engine.chooseTargetSkills("cursor", { kind: "picked" });
    await engine.chooseTargetSkills("codex", { kind: "every" });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(engine);
    await findSkill(user, "acme/pdf-tools");
    await user.click(
      await screen.findByRole("checkbox", { name: "Claude Code" })
    );
    expect(
      screen.getByText(/^OpenAI Codex gets new Skills from acme/)
    ).toBeVisible();

    await engine.chooseTargetSkills("cursor", { kind: "every" });
    await engine.chooseTargetSkills("codex", { kind: "picked" });
    await fireEvent.focus(window);

    expect(
      await screen.findByText(
        "Cursor gets new Skills from acme/pdf-tools. Deselect it to leave it out this time."
      )
    ).toBeVisible();
    expect(checkbox("Cursor")).toBeChecked();
    expect(checkbox("OpenAI Codex")).not.toBeChecked();
    expect(checkbox("Claude Code")).not.toBeChecked();
  });

  it("selects an AI tool that was turned on before it was asked", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installAiTool("cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    renderLoadout(engine);
    await findSkill(user, "acme/pdf-tools");
    await screen.findByRole("checkbox", { name: "Claude Code" });
    await engine.setTargetEnabled("cursor", true);
    await fireEvent.focus(window);
    expect(
      await screen.findByRole("checkbox", { name: "Cursor" })
    ).not.toBeChecked();

    await engine.chooseTargetSkills("cursor", { kind: "every" });
    await fireEvent.focus(window);

    await waitFor(() => expect(checkbox("Cursor")).toBeChecked());
  });

  it("explains shared folder visibility even when the other AI tool is unselected", async () => {
    await sandbox.enableTargets("codex", "cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");
    const choices = within(
      await screen.findByRole("group", { name: "Install copies in" })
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
      await screen.findByRole("group", { name: "Install copies in" })
    );
    await user.click(screen.getByRole("checkbox", { name: "pdf-tools" }));
    const cursor = choices.getByRole("checkbox", { name: "Cursor" });
    await user.click(cursor);
    await user.click(choices.getByRole("checkbox", { name: "Claude Code" }));
    expect(choices.queryAllByRole("checkbox", { checked: true })).toHaveLength(
      0
    );
    expect(screen.queryByRole("button", { name: "Library only" })).toBeNull();
    await reviewInstallation(user);
    expect(
      screen.getByRole("heading", { name: "Save to your Library" })
    ).toHaveFocus();
    expect(screen.getByText("1 Skill · Library only")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Add to Library" })
    ).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Select" }));
    expect(checkbox("pdf-tools")).toBeChecked();
    await user.click(checkbox("Cursor"));
    await user.click(checkbox("Claude Code"));
    await reviewInstallation(user);
    await user.click(screen.getByRole("button", { name: "Install 1 Skill" }));
    expect(await findActiveTargets("pdf-tools")).toEqual([
      "Claude Code",
      "Cursor",
    ]);
  });

  it.each([false, true])(
    "saves a first Skill to the Library only (AI tools detected: %s)",
    async (detected) => {
      if (detected) {
        await sandbox.installAiTool("cursor");
        await sandbox.installAiTool("claude-code");
      }
      sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
      const user = userEvent.setup();
      renderLoadout(sandbox.launchEngine());
      await findSkill(user, "acme/pdf-tools");

      expect(
        await screen.findByRole("heading", { name: "Library only", level: 2 })
      ).toBeVisible();
      expect(
        screen.getByRole("heading", { name: "Choose Skills and AI tools" })
      ).toHaveFocus();
      const explanation =
        "Loadout isn’t managing Skills for any AI tools. This Skill won’t be installed in an AI tool yet.";
      expect(
        screen.getByRole("button", { name: "Choose AI Tools" })
      ).toHaveAccessibleDescription(explanation);
      await reviewInstallation(user);
      expect(
        screen.getByText(
          "No AI tools selected. You can install copies later from your Library."
        )
      ).toBeVisible();
      const plan = within(
        screen.getByRole("region", { name: "Installation plan" })
      );
      expect(plan.getByText("Library")).toBeVisible();
      expect(plan.getByText("1 Skill")).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Add to Library" })
      ).toHaveAccessibleDescription("1 Skill · Library only acme/pdf-tools");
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
    }
  );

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
      name: "Install copies in",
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
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(engineWithLateFolder("cursor"));
    await findSkill(user, "acme/pdf-tools");

    await reviewInstallation(user);
    await user.click(
      await screen.findByRole("button", { name: "Install 1 Skill" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't install pdf-tools: Cursor already has a folder named pdf-tools"
    );
    await user.click(screen.getByRole("button", { name: "Review pdf-tools" }));
    expect(
      within(screen.getByRole("region", { name: "pdf-tools" })).getByText(
        "acme/pdf-tools"
      )
    ).toBeVisible();
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    const targetChoice = screen.getByRole("group", {
      name: "Install copies in",
    });
    await user.click(
      within(targetChoice).getByRole("checkbox", { name: "Cursor" })
    );
    await reviewInstallation(user);
    await user.click(
      await screen.findByRole("button", { name: "Install 1 Skill" })
    );

    expect(await findActiveTargets("pdf-tools")).toEqual(["Claude Code"]);
  });

  it("explains during review which folder it can't replace and installs everywhere else", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const notes = { "notes.md": "my notes, not a Skill" };
    const folder = await sandbox.seedTargetFolder("cursor", "pdf-tools", notes);
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");

    await reviewInstallation(user);
    expect(
      await screen.findByRole("heading", {
        name: "This copy can't be installed",
      })
    ).toHaveFocus();
    expect(
      screen.getByText(
        "Cursor already has a folder named pdf-tools that isn't a Skill, and Loadout won't overwrite it. Move or rename that folder, then try again."
      )
    ).toBeVisible();
    expect(screen.queryByRole("checkbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Install 1 Skill" }));

    expect(await findActiveTargets("pdf-tools")).toEqual(["Claude Code"]);
    expect(await filesIn(folder)).toEqual(notes);
  });

  it("offers to replace only the Skills among the existing folders", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.seedTargetFolder("cursor", "alpha", { "SKILL.md": "own" });
    const drafts = { "todo.txt": "later" };
    const folder = await sandbox.seedTargetFolder("cursor", "beta", drafts);
    sandbox.github.publish("acme/skills", {
      files: collectionFiles(["alpha", "beta"]),
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "Select all Skills" })
    );

    await reviewInstallation(user);
    expect(screen.getByText("2 existing folders in Cursor")).toBeVisible();
    expect(screen.getByRole("button", { name: /^Cursor/ })).toHaveTextContent(
      "1 kept · 0 replaced · 1 skipped"
    );
    expect(
      screen.getByText(/folder named beta that isn't a Skill/)
    ).toBeVisible();
    expect(
      screen.queryByRole("checkbox", { name: "beta, replace in Cursor" })
    ).toBeNull();
    await user.click(checkbox("Replace all in Cursor"));
    expect(checkbox("Replace all in Cursor")).toBeChecked();
    expect(checkbox("Replace all in Cursor")).not.toBePartiallyChecked();
    await user.click(
      screen.getByRole("button", { name: "Install and replace 1 folder" })
    );

    await expectToast("Added 2 Skills to your Library.");
    expect(await filesIn(sandbox.skillFolderIn("cursor", "alpha"))).toEqual(
      namedSkillFiles("alpha")
    );
    expect(await filesIn(folder)).toEqual(drafts);
  });

  it("starts review at an AI tool with a Skill to replace and still shows what it skips elsewhere", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      "notes.md": "my notes, not a Skill",
    });
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");

    await reviewInstallation(user);
    expect(
      screen.getByText(
        /^Cursor already has a Skill with the same name\. Check it/
      )
    ).toBeVisible();
    expect(checkbox("pdf-tools, replace in Cursor")).toBeVisible();
    const cursor = screen.getByRole("button", { name: /^Cursor/ });
    expect(cursor).toHaveAttribute("aria-pressed", "true");
    expect(cursor).toHaveTextContent("1 kept · 0 replaced");
    expect(cursor).not.toHaveTextContent("skipped");

    const claudeCode = screen.getByRole("button", { name: /^Claude Code/ });
    expect(claudeCode).toHaveTextContent("1 skipped");
    expect(claudeCode).not.toHaveTextContent("kept");
    await user.click(claudeCode);
    expect(
      screen.getByText(/^Claude Code already has a folder named pdf-tools/)
    ).toBeVisible();
  });

  it("asks again if an approved Skill has become an ordinary folder", async () => {
    await sandbox.enableTargets("cursor");
    const folder = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
      "notes.md": "mine",
    });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/pdf-tools");
    await reviewInstallation(user);
    await user.click(checkbox("pdf-tools, replace in Cursor"));
    await removePath(join(folder, "SKILL.md"));

    await user.click(
      screen.getByRole("button", { name: "Install and replace 1 folder" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The installation has changed."
    );
    await reviewInstallation(user);
    expect(
      screen.getByRole("heading", { name: "This copy can't be installed" })
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Add to Library" })
    ).toBeEnabled();
    expect(await filesIn(folder)).toEqual({ "notes.md": "mine" });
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

    await reviewInstallation(user);
    expect(
      await screen.findByRole("checkbox", {
        name: "pdf-tools, replace in Cursor",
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

    await reviewInstallation(user);
    await user.click(
      await screen.findByRole("checkbox", {
        name: "pdf-tools, replace in Cursor",
      })
    );
    expect(
      within(screen.getByRole("main")).getByText(
        "All existing files in 1 folder will be permanently overwritten."
      )
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Install and replace 1 folder" })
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

    await reviewInstallation(user);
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

async function selectBothWithCursorCollisions(engine = sandbox.launchEngine()) {
  const own = { "SKILL.md": "my version" };
  const pdf = await sandbox.seedTargetFolder("cursor", "pdf-tools", own);
  const notes = await sandbox.seedTargetFolder("cursor", "release-notes", own);
  sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
  const user = userEvent.setup();
  renderLoadout(engine);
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
    await reviewInstallation(user);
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
      await reviewInstallation(user);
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
    await reviewInstallation(user);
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
      within(screen.getByRole("region", { name: "slides" })).getByText(
        "acme/slides"
      )
    ).toBeVisible();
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
    await reviewInstallation(user);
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

  it("lists a new Skill alphabetically while it installs and once it is saved", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    await sandbox.installSkill("acme/tools", slidesFiles, []);
    sandbox.github.publish("acme/tools", { files: namedSkillFiles("release") });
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
    await findSkill(user, "acme/tools");
    await reviewInstallation(user);
    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );
    await screen.findByRole("listitem", { name: "Installing release" });
    expect(rowNames()).toEqual(["pdf-tools", "Installing release", "slides"]);
    pending.release();
    await findManagedSkillRow("release");
    expect(rowNames()).toEqual(["pdf-tools", "release", "slides"]);
  });

  it("focuses the first row of an install and reports its failure there when folder and Skill names sort differently", async () => {
    sandbox.github.publish("acme/tools", {
      files: {
        "first/SKILL.md": slidesFiles["SKILL.md"],
        "second/SKILL.md": pdfToolsFiles["SKILL.md"],
      },
    });
    const user = userEvent.setup();
    const pending = gate();
    renderLoadout({
      ...sandbox.launchEngine(),
      async installSkills() {
        await pending.waiting;
        throw new Error("Unavailable");
      },
    });
    await findSkill(user, "acme/tools");
    await user.click(
      await screen.findByRole("checkbox", { name: "Select all Skills" })
    );
    await reviewInstallation(user);
    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );
    const first = await screen.findByRole("listitem", {
      name: "Installing pdf-tools",
    });
    expect(rowNames()).toEqual(["Installing pdf-tools", "Installing slides"]);
    await waitFor(() => expect(first).toHaveFocus());
    pending.release();
    expect(await within(first).findByRole("alert")).toHaveTextContent(
      "Loadout couldn't install pdf-tools and slides: Unavailable"
    );
    expect(first).toHaveAccessibleName("Failed to install pdf-tools");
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
      await reviewInstallation(user);
      await user.click(
        await screen.findByRole("button", { name: "Add to Library" })
      );
    }
    expect(await screen.findByText("Queued")).toBeVisible();
    expect(
      screen.getByRole("listitem", { name: "Installing pdf-tools" })
    ).toHaveAccessibleDescription("Queued");
    // acme/pdf-tools comes before acme/slides, although it was queued second.
    expect(rowNames()).toEqual(["Installing pdf-tools", "Installing slides"]);
    first.release();
    await findManagedSkillRow("pdf-tools");
    expect(rowNames()).toEqual(["pdf-tools", "Failed to install slides"]);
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
    await reviewInstallation(user);
    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );
    await findSkill(user, "acme/pdf-tools");
    await reviewInstallation(user);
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
      async findPlacementConflicts(names, targets) {
        await checking.waiting;
        return engine.findPlacementConflicts(names, targets);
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
      await main.findByRole("checkbox", { name: "Claude Code" })
    );
    await user.click(await main.findByRole("checkbox", { name: "pdf-tools" }));
    await user.click(main.getByRole("checkbox", { name: "release-notes" }));
    await reviewInstallation(user);
    const install = main.getByRole("button", { name: "Add to Library" });
    await user.click(install);
    expect(main.getByText("Preparing installation…")).toBeVisible();
    expect(
      main.getByText(
        "No AI tools selected. You can install copies later from your Library."
      )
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
      within(pdfTools).getByText("main", { selector: "code" })
    ).toBeVisible();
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
    expect(
      screen.getByRole("button", { name: "Review installation" })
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
    await reviewInstallation(user);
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
    await reviewInstallation(user);
    expect(main.scrollTop).toBe(0);
    main.scrollTop = 249;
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

  it("clears every replacement when a Skill is deselected and reselected", async () => {
    await sandbox.enableTargets("cursor");
    const { user } = await selectBothWithCursorCollisions();
    await reviewInstallation(user);
    await user.click(checkbox("pdf-tools, replace in Cursor"));
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(checkbox("release-notes"));
    await reviewInstallation(user);
    expect(checkbox("pdf-tools, replace in Cursor")).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(checkbox("release-notes"));
    await reviewInstallation(user);
    expect(checkbox("Replace all in Cursor")).not.toBePartiallyChecked();
    expect(
      screen.getByRole("button", { name: "Add to Library" })
    ).toBeEnabled();
  });

  it("clears every approval even if the original selection is restored during a folder refresh", async () => {
    await sandbox.enableTargets("claude-code");
    const names = ["all", "two", "three"];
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
      async findPlacementConflicts(skillNames, targets) {
        if (delay) await pending.waiting;
        return engine.findPlacementConflicts(skillNames, targets);
      },
    });
    await findSkill(user, "acme/skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "Select all Skills" })
    );
    await reviewInstallation(user);
    await user.click(checkbox("Replace all in Claude Code"));
    await user.click(screen.getByRole("button", { name: "Back" }));
    const action = screen.getByRole("button", { name: "Review folders" });
    delay = true;
    try {
      await fireEvent.focus(window);
      await waitFor(() => expect(action).toHaveAttribute("aria-busy", "true"));
      await user.click(checkbox("two"));
      expect(screen.getByText("2 existing folders to review")).toBeVisible();
      await user.click(checkbox("two"));
      expect(action).toHaveAttribute("aria-disabled", "true");
      await user.click(action);
      expect(checkbox("two")).toBeChecked();
    } finally {
      pending.release();
    }
    await reviewInstallation(user);
    const all = checkbox("Replace all in Claude Code");
    expect(all).not.toBeChecked();
    expect(all).not.toBePartiallyChecked();
    await user.click(checkbox("three, replace in Claude Code"));
    await user.click(
      screen.getByRole("button", { name: "Install and replace 1 folder" })
    );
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
    expect(
      await screen.findByText("8 existing folders to review")
    ).toBeVisible();
    await reviewInstallation(user);
    expect(
      screen.getByRole("heading", { name: "Choose which Skills to overwrite" })
    ).toHaveFocus();
    expect(screen.getByText("5 Skills · 3 AI tools")).toBeVisible();
    const main = within(screen.getByRole("main"));
    expect(main.getByText("All existing folders will be kept.")).toBeVisible();
    const tools = within(
      screen.getByRole("group", { name: "AI tools with existing folders" })
    );
    expect(tools.getAllByRole("button")).toHaveLength(3);
    const announcements = observeAnnouncements();
    for (const tool of ["Claude Code", "Cursor", "OpenAI Codex"]) {
      const choice = tools.getByRole("button", { name: new RegExp(tool) });
      await user.click(choice);
      const all = checkbox("Replace all in " + tool);
      expect(all).not.toBeChecked();
      await user.click(all);
      expect(all).toBeChecked();
      await user.click(checkbox("code-review, replace in " + tool));
      expect(all).toBePartiallyChecked();
      expect(choice).toHaveTextContent(
        tool === "OpenAI Codex" ? "1 kept · 1 replaced" : "1 kept · 2 replaced"
      );
    }
    const warning =
      "All existing files in 5 folders will be permanently overwritten.";
    expect(main.getByText(warning)).toBeVisible();
    expect(announcements.at(-1)).toBe(warning);
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(
      screen.getByRole("heading", { name: "Choose Skills and AI tools" })
    ).toHaveFocus();
    await reviewInstallation(user);
    expect(checkbox("Replace all in Claude Code")).toBePartiallyChecked();
    expect(main.getByText(warning)).toBeVisible();
    expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([]);
    expect(await filesIn(sandbox.skillFolderIn("cursor", "wait-what"))).toEqual(
      own
    );
    await user.click(
      screen.getByRole("button", { name: "Install and replace 5 folders" })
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

    await reviewInstallation(user);
    expect(
      await screen.findByRole("checkbox", {
        name: "release-notes, replace in Cursor",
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
    await reviewInstallation(user);
    expect(
      screen.getByRole("heading", { name: "Choose which Skills to overwrite" })
    ).toHaveFocus();
    expect(
      screen.getByText(
        "Cursor already has Skills with the same names. Check the ones you want Loadout to replace and manage. Unchecked copies stay untouched."
      )
    ).toBeVisible();
    const all = checkbox("Replace all in Cursor");
    await user.click(all);
    await user.click(checkbox("pdf-tools, replace in Cursor"));
    expect(all).toBePartiallyChecked();
    await user.click(all);
    expect(all).not.toBeChecked();
    expect(all).not.toBePartiallyChecked();
    expect(checkbox("release-notes, replace in Cursor")).not.toBeChecked();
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
    await reviewInstallation(user);
    const install = await screen.findByRole("button", {
      name: "Install 1 Skill",
    });
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    await user.click(install);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The installation has changed. No Skills are available to add."
    );
    expect(screen.getByRole("alert")).toHaveFocus();
    expect(screen.getByRole("heading", { name: "Add Skill" })).toBeVisible();
    expect(screen.queryByText("Review")).toBeNull();
    expect(await filesIn(sandbox.homeDir)).toEqual({});
  });

  it("requires confirmation again when a selected Target is disabled before submission", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    renderLoadout(engine);
    await findSkill(user, "acme/pdf-tools");
    await reviewInstallation(user);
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
    await reviewInstallation(user);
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
    const replacement = "pdf-tools, replace in Cursor";
    await reviewInstallation(user);
    await user.click(checkbox(replacement));
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(checkbox("Select all Skills"));
    expect(screen.getByRole("radio", { name: /^stable/ })).toBeChecked();
    expect(checkbox("slides")).not.toBeChecked();
    await reviewInstallation(user);
    expect(checkbox(replacement)).not.toBeChecked();
    await user.click(checkbox(replacement));
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByRole("radio", { name: /^beta/ }));
    await user.click(screen.getByRole("radio", { name: /^stable/ }));
    await reviewInstallation(user);
    expect(checkbox(replacement)).not.toBeChecked();
    await user.click(checkbox(replacement));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await findSkill(user, "acme/variants");
    await user.click(await screen.findByRole("radio", { name: /^stable/ }));
    await reviewInstallation(user);
    expect(checkbox(replacement)).not.toBeChecked();
    expect(await filesIn(folder)).toEqual(original);
  });

  it("announces the loss and replaces every approved folder on final confirmation", async () => {
    await sandbox.enableTargets("cursor");
    const { user, pdf, notes } = await selectBothWithCursorCollisions();
    await reviewInstallation(user);
    expect(
      screen.getByRole("button", { name: "Add to Library" })
    ).toBeVisible();
    const messages = observeAnnouncements();
    await user.click(checkbox("Replace all in Cursor"));
    expect(messages).toEqual([
      "All existing files in 2 folders will be permanently overwritten.",
    ]);
    await user.click(
      screen.getByRole("button", { name: "Install and replace 2 folders" })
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
      async findPlacementConflicts(names, targets) {
        if (delay) {
          delay = false;
          await pending.waiting;
        } else if (fail) {
          fail = false;
          throw new Error("Read failed");
        }
        return engine.findPlacementConflicts(names, targets);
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
    expect(cursor).not.toBeChecked();
    await reviewInstallation(user);
    await user.click(checkbox("pdf-tools, replace in Claude Code"));
    pending.release();
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(checkbox("Cursor"));
    await reviewInstallation(user);
    expect(checkbox("pdf-tools, replace in Claude Code")).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: /Cursor/ }));
    await user.click(checkbox("pdf-tools, replace in Cursor"));
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(checkbox("Claude Code"));
    await reviewInstallation(user);
    expect(checkbox("pdf-tools, replace in Cursor")).not.toBeChecked();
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
      async findPlacementConflicts(names, targets) {
        if (!fail) return engine.findPlacementConflicts(names, targets);
        await pending.waiting;
        throw new Error("Folder read failed");
      },
    });
    await findSkill(user, "acme/pdf-tools");
    await reviewInstallation(user);
    const replace = await screen.findByRole("checkbox", {
      name: "pdf-tools, replace in Cursor",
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
      await screen.findByRole("button", {
        name: "Install and replace 1 folder",
      })
    ).toHaveFocus();
    expect(checkbox("pdf-tools, replace in Cursor")).toBeChecked();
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
        async findPlacementConflicts(names, targets) {
          if (fail) throw new Error("Could not read folders");
          if (retry) await pending.waiting;
          return engine.findPlacementConflicts(names, targets);
        },
      });
      await findSkill(user, "acme/skills");
      await user.click(
        await screen.findByRole("checkbox", { name: "Select all Skills" })
      );
      const previous = existing
        ? "1 existing folder to review"
        : "No existing folders to review";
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

  it("withdraws Ready to install if the folder check fails while reviewing", async () => {
    await sandbox.enableTargets("cursor");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    let fail = false;
    renderLoadout({
      ...engine,
      async findPlacementConflicts(names, targets) {
        if (fail) throw new Error("Folder unavailable");
        return engine.findPlacementConflicts(names, targets);
      },
    });
    await findSkill(user, "acme/pdf-tools");
    await reviewInstallation(user);
    const ready = { name: "Ready to install" };
    expect(screen.getByRole("heading", ready)).toBeVisible();
    fail = true;
    await fireEvent.focus(window);
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.queryByRole("heading", ready)).toBeNull();
    expect(screen.queryByText(/No folders need replacing/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Install 1 Skill" })
    ).toBeNull();
    fail = false;
    await user.click(retry);
    expect(await screen.findByRole("heading", ready)).toBeVisible();
    expect(await engine.listLibrarySkills()).toEqual([]);
  });

  it("shows one actionable error when a changed Target needs a folder check that fails", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    let fail = false;
    renderLoadout({
      ...engine,
      async findPlacementConflicts(names, targets) {
        if (fail) throw new Error("Could not read folders");
        return engine.findPlacementConflicts(names, targets);
      },
    });
    await findSkill(user, "acme/pdf-tools");
    await screen.findByText("No existing folders to review");
    await engine.setTargetEnabled("cursor", false);
    fail = true;
    await reviewInstallation(user);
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
      async findPlacementConflicts(names, targets) {
        if (fail) throw new Error("Read failed");
        return engine.findPlacementConflicts(names, targets);
      },
    });
    await findSkill(user, "acme/pdf-tools");
    await reviewInstallation(user);
    await user.click(
      await screen.findByRole("checkbox", {
        name: "pdf-tools, replace in Cursor",
      })
    );
    const action = screen.getByRole("button", {
      name: "Install and replace 1 folder",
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
    await reviewInstallation(user);
    expect(checkbox("pdf-tools, replace in Claude Code")).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: /Cursor/ }));
    expect(checkbox("pdf-tools, replace in Cursor")).toBeChecked();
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
      async findPlacementConflicts(skills, targets) {
        if (delay) await pending.waiting;
        return engine.findPlacementConflicts(skills, targets);
      },
    });
    await findSkill(user, "acme/skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "Select all Skills" })
    );
    await user.click(checkbox("three"));
    await reviewInstallation(user);
    await user.click(checkbox("Replace all in Cursor"));
    await sandbox.seedTargetFolder("claude-code", "two", { "SKILL.md": "new" });
    const action = screen.getByRole("button", {
      name: "Install and replace 2 folders",
    });
    await user.click(action);
    expect(await screen.findByRole("alert")).toHaveFocus();
    expect(screen.getByText("3 existing folders to review")).toBeVisible();
    delay = true;
    try {
      await user.click(checkbox("three"));
      expect(screen.getByText("4 existing folders to review")).toBeVisible();
      const review = screen.getByRole("button", { name: "Review folders" });
      expect(review).not.toHaveAttribute("aria-disabled");
      await user.click(review);
      expect(
        screen.getByRole("button", { name: "Install 3 Skills" })
      ).toBeVisible();
    } finally {
      pending.release();
    }
  });

  it("drops approvals for folders that no longer match on refresh", async () => {
    await sandbox.enableTargets("cursor");
    const { user, pdf } = await selectBothWithCursorCollisions();
    await reviewInstallation(user);
    await user.click(checkbox("Replace all in Cursor"));
    await removePath(pdf);
    await fireEvent.focus(window);
    expect(
      await screen.findByText("1 existing folder in Cursor")
    ).toBeVisible();
    expect(checkbox("Replace all in Cursor")).toHaveFocus();
    expect(checkbox("release-notes, replace in Cursor")).toBeChecked();
    expect(
      screen.getByRole("button", { name: "Install and replace 1 folder" })
    ).toBeVisible();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "new",
    });
    await fireEvent.focus(window);
    expect(
      await screen.findByRole("checkbox", {
        name: "pdf-tools, replace in Cursor",
      })
    ).not.toBeChecked();
    expect(checkbox("Replace all in Cursor")).toBePartiallyChecked();
  });

  it("never extends bulk consent to a new conflict discovered at submission", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const { user, pdf, notes } = await selectBothWithCursorCollisions();
    await reviewInstallation(user);
    expect(
      screen.getByText(/^Cursor already has Skills with the same names\./)
    ).toBeVisible();
    await user.click(checkbox("Replace all in Cursor"));
    const local = { "SKILL.md": "new conflict", "local.txt": "keep me" };
    const late = await sandbox.seedTargetFolder(
      "claude-code",
      "pdf-tools",
      local
    );
    const submit = screen.getByRole("button", {
      name: "Install and replace 2 folders",
    });
    await user.click(submit);
    expect(await screen.findByRole("alert")).toHaveFocus();
    expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([]);
    await reviewInstallation(user);
    expect(
      screen.getByText(
        /^These AI tools already have Skills with the same names\./
      )
    ).toBeVisible();
    expect(checkbox("pdf-tools, replace in Claude Code")).not.toBeChecked();
    await user.click(
      screen.getByRole("button", { name: "Install and replace 2 folders" })
    );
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
    const { engine, settled } = watchReads(sandbox.launchEngine());
    renderLoadout(engine);
    await findSkill(user, "acme/pdf-tools");
    await reviewInstallation(user);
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
    await settled();
    await reviewInstallation(user);
    expect(
      await screen.findByRole("checkbox", {
        name: "pdf-tools, replace in Cursor",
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
    const { engine, settled } = watchReads(engineWithLateFolder("claude-code"));
    const { user, pdf, notes, own } =
      await selectBothWithCursorCollisions(engine);
    async function resolveBoth() {
      await reviewInstallation(user);
      const replace = checkbox("pdf-tools, replace in Cursor");
      expect(replace).not.toBeChecked();
      await user.click(replace);
      await user.click(
        screen.getByRole("button", { name: "Install and replace 1 folder" })
      );
    }
    await resolveBoth();
    expect(await screen.findByRole("alert")).toHaveTextContent("isn't a Skill");
    expect(await filesIn(pdf)).toEqual(own);
    await user.click(screen.getByRole("button", { name: "Review pdf-tools" }));
    await settled();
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
    await reviewInstallation(user);
    if (sameFolder)
      await user.click(
        await screen.findByRole("checkbox", {
          name: "pdf-tools, replace in Cursor",
        })
      );
    await user.click(
      await screen.findByRole("button", {
        name: sameFolder ? "Install and replace 1 folder" : "Install 1 Skill",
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
    expect(
      screen.getByRole("button", { name: "Review installation" })
    ).toBeDisabled();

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
    await reviewInstallation(user);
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
    expect(
      screen.getByRole("heading", { name: "Choose Skills and AI tools" })
    ).toBeVisible();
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
    await reviewInstallation(user);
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
      await screen.findByRole("button", { name: "Review installation" })
    ).toHaveFocus();
    expect(screen.getByRole("radio", { name: /^stable\// })).toBeChecked();
    await user.click(screen.getByText("2 files"));
    expect(screen.getByText("reference/forms.md")).toBeVisible();
    await reviewInstallation(user);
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
    const action = await main.findByRole("button", {
      name: "Review installation",
    });
    expect(politeRegion()).toHaveTextContent("Found 2 Skills in 3 folders.");
    expect(action).toBeDisabled();
    expect(action).toHaveAccessibleDescription(
      "0 Skills selected Select at least one Skill to continue."
    );
    const messages = observeAnnouncements();
    await user.click(main.getByRole("radio", { name: /^beta\// }));
    await user.click(main.getByRole("radio", { name: /^stable\// }));
    expect(action).toBeEnabled();
    expect(await main.findByText("1 Skill selected")).toBeVisible();
    await user.click(main.getByRole("checkbox", { name: "Cursor" }));
    const slides = main.getByRole("checkbox", { name: "slides" });
    await user.click(slides);
    expect(await main.findByText("2 Skills selected")).toBeVisible();
    await user.click(main.getByRole("checkbox", { name: "Claude Code" }));
    expect(main.getByText("Library only")).toBeVisible();
    expect(action).toHaveAccessibleName("Review installation");
    expect(action).toBeEnabled();
    await user.click(main.getByRole("radio", { name: "Skip pdf-tools" }));
    await user.click(slides);
    expect(action).toBeDisabled();
    expect(action).toHaveAccessibleDescription(
      "0 Skills selected Select at least one Skill to continue."
    );
    expect(
      main.getByText("Select at least one Skill to continue.")
    ).toBeVisible();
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
    await reviewInstallation(user);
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
    expect(screen.getByRole("heading", { name: "Add Skill" })).toHaveFocus();
    expect(screen.queryByText("Select")).toBeNull();
    expect(screen.queryByText("Review")).toBeNull();
    expect(screen.queryByText(/Choose which AI tools get a copy/)).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: /Review installation|Review folders|Install|Add to Library/,
      })
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await findManagedSkillRow("pdf-tools")).toBeVisible();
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
      screen.queryByRole("button", {
        name: /Review installation|Review folders|Install|Add to Library/,
      })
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
        name: /Review installation|Review folders|Install|Add to Library|Select all/,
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
