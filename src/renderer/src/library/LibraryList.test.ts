import userEvent from "@testing-library/user-event";
import { fireEvent, screen, waitFor, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import {
  collectionFiles,
  namedSkillFiles,
  pdfToolsFiles,
  skillMarkdown,
  slidesFiles,
  revisedPdfToolsFiles,
} from "../../../core/testing/skill-fixtures";
import {
  observeAnnouncements,
  waitForAnnouncer,
} from "../testing/announcements";
import { installLibraryPair } from "../testing/library-pair";
import {
  findPlace,
  findSkillRow,
  openSkill,
  openTool,
  tab,
} from "../testing/loadout-queries";
import { installWithMixedDrift } from "../testing/mixed-drift";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();

afterEach(() => {
  vi.useRealTimers();
});

function button(name: string | RegExp) {
  return screen.getByRole("button", { name });
}

function shownSkills() {
  return screen
    .queryAllByRole("listitem")
    .flatMap((row) => row.dataset.skill ?? []);
}

function jumpMenu() {
  return screen.getByRole("combobox", { name: "Show Skills for" });
}

function openLibrary(engine = sandbox.launchEngine()) {
  renderLoadout(engine);
  return userEvent.setup();
}

describe("every Skill in the Library", () => {
  it("groups Skills by repository and says where each one is on", async () => {
    await sandbox.enableTargets("claude-code", "cursor", "codex");
    await sandbox.installSkill("studio/tools", pdfToolsFiles, []);
    await sandbox.installSkill(
      "Acme/tools",
      { "guides/slides/SKILL.md": slidesFiles["SKILL.md"] },
      ["claude-code", "cursor", "codex"]
    );
    await sandbox.installSkill(
      "acme/TOOLS",
      { "notes/SKILL.md": namedSkillFiles("notes")["SKILL.md"] },
      ["cursor"]
    );
    openLibrary();
    expect(await findSkillRow("notes")).toHaveTextContent("Cursor");
    expect(await findSkillRow("slides")).toHaveTextContent("All tools");
    expect(await findSkillRow("pdf-tools")).toHaveTextContent("Not in use");
    // One repository however it is spelled, and in order by name.
    const acme = within(screen.getByRole("region", { name: "Acme/tools" }));
    expect(acme.getByText("2 Skills")).toBeVisible();
    expect(shownSkills()).toEqual(["notes", "slides", "pdf-tools"]);
    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent.trim())
    ).toEqual(["AI tools", "Acme/tools", "studio/tools"]);
    expect(await findPlace("All Skills")).toHaveTextContent("3");
    expect(await findPlace("Cursor")).toHaveTextContent("2");
    // Turning Skills on belongs to one AI tool's page.
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("doesn't call a Skill unused while an AI tool it's in isn't checked", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/slides", slidesFiles, ["cursor"]);
    await sandbox.hideAiTool("cursor");
    openLibrary();
    expect(await findSkillRow("slides")).toHaveTextContent(
      "Not checked in Cursor"
    );
  });

  it("lists only the Skills in use, or only the ones that aren't", async () => {
    await sandbox.enableTargets("claude-code", "cursor", "codex");
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    await sandbox.installSkill("acme/notes", namedSkillFiles("notes"), []);
    await sandbox.installSkill("acme/pdf", pdfToolsFiles, ["cursor"]);
    // Loadout can't tell, so it doesn't call this one unused.
    await sandbox.hideAiTool("cursor");
    const user = openLibrary();
    await findSkillRow("slides");
    const filter = within(screen.getByRole("radiogroup", { name: "Show" }));
    await user.click(filter.getByRole("radio", { name: "In use 2" }));
    expect(shownSkills()).toEqual(["pdf-tools", "slides"]);
    await user.click(filter.getByRole("radio", { name: "Not in use 1" }));
    expect(shownSkills()).toEqual(["notes"]);
    await user.click(filter.getByRole("radio", { name: "All 3" }));
    expect(shownSkills()).toHaveLength(3);
  });

  it("counts what a repository has in the list, out of all it has", async () => {
    await sandbox.enableTargets("cursor");
    sandbox.github.publish("acme/tools", {
      files: collectionFiles(["alpha", "beta"]),
    });
    const engine = sandbox.launchEngine();
    const { skills } = await engine.previewSource("acme/tools");
    await engine.installSkills([
      { source: skills[0]!.source, targetIds: ["cursor"] },
      { source: skills[1]!.source, targetIds: [] },
    ]);
    const user = openLibrary();
    const tools = within(
      await screen.findByRole("region", { name: "acme/tools" })
    );
    expect(tools.getByText("2 Skills")).toBeVisible();
    await user.click(screen.getByRole("radio", { name: "In use 1" }));
    expect(tools.getByText("1 of 2 Skills")).toBeVisible();
  });

  it("replaces where a Skill is on with what needs attention", async () => {
    await installWithMixedDrift(sandbox);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    const user = openLibrary();
    expect(await findSkillRow("pdf-tools")).toHaveTextContent(
      "Modified in Cursor"
    );
    await openTool(user, "Claude Code");
    await user.click(button("acme/pdf-tools"));
    // Its copy there is gone, so it's off like any other.
    const claude = screen.getByRole("switch", {
      name: "pdf-tools in Claude Code",
    });
    expect(claude).not.toBeChecked();
    expect(claude).not.toHaveAccessibleDescription();
    expect(await findPlace("Claude Code")).toHaveTextContent("1");
  });

  it("keeps a closed repository closed through refreshes and other screens", async () => {
    await installLibraryPair(sandbox);
    const engine = sandbox.launchEngine();
    const user = openLibrary(engine);
    await findSkillRow("pdf-tools");
    const documents = button("acme/documents");
    expect(documents).toHaveAttribute("aria-expanded", "true");
    documents.focus();
    await user.keyboard("{Enter}");
    expect(documents).toHaveFocus();
    expect(shownSkills()).toEqual(["slides"]);

    await sandbox.installSkill("acme/documents", namedSkillFiles("notes"), []);
    await fireEvent.focus(window);
    await vi.waitFor(() =>
      expect(
        within(
          screen.getByRole("region", { name: "acme/documents" })
        ).getByText("2 Skills")
      ).toBeVisible()
    );
    await user.click(tab("Settings"));
    await user.click(tab("Library"));
    expect(shownSkills()).toEqual(["slides"]);

    // A search looks inside every repository.
    const search = screen.getByRole("searchbox");
    await user.type(search, "notes");
    expect(shownSkills()).toEqual(["notes"]);
    await user.clear(search);
    expect(shownSkills()).toEqual(["slides"]);
  });

  it("returns to the Skill and the place in the list the user came from", async () => {
    await installLibraryPair(sandbox);
    const user = openLibrary();
    await findSkillRow("slides");
    const main = screen.getByRole("main");
    main.scrollTop = 120;
    await openSkill(user, "slides");
    expect(main.scrollTop).toBe(0);
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    await user.click(button("All Skills"));
    expect(main.scrollTop).toBe(120);
    expect(
      within(await findSkillRow("slides")).getByRole("button")
    ).toHaveFocus();
  });

  it("jumps to an AI tool from the menu a narrow window shows", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/slides", slidesFiles, ["cursor"]);
    const user = openLibrary();
    await findSkillRow("slides");
    const jump = screen.getByRole("combobox", { name: "Show Skills for" });
    expect(jump).toHaveDisplayValue("All Skills");
    await user.selectOptions(jump, "Cursor");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Cursor"
    );
    expect(jump).toHaveDisplayValue("Cursor");
    expect(jump).toHaveFocus();
  });

  it("reaches Updates from that menu too, and back", async () => {
    await installWithMixedDrift(sandbox);
    sandbox.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
    const engine = sandbox.launchEngine();
    await engine.checkForUpdates();
    const user = openLibrary(engine);
    await findSkillRow("pdf-tools");
    await user.selectOptions(jumpMenu(), "Updates (1)");
    expect(
      screen.getByRole("heading", { level: 1, name: "Updates" })
    ).toBeVisible();
    expect(jumpMenu()).toHaveDisplayValue("Updates (1)");
    // Each page has its own, and the keyboard stays on whichever is shown.
    expect(jumpMenu()).toHaveFocus();
    await user.selectOptions(jumpMenu(), "Cursor");
    expect(jumpMenu()).toHaveFocus();
    expect(
      screen.getByRole("heading", { level: 1, name: "Cursor" })
    ).toBeVisible();
    expect(jumpMenu()).toHaveDisplayValue("Cursor");
    // Each page's menu still names that page the next time it is opened.
    await user.selectOptions(jumpMenu(), "Updates (1)");
    expect(jumpMenu()).toHaveDisplayValue("Updates (1)");
  });

  it("mentions AI tools only while there are any", async () => {
    await sandbox.enableTargets("cursor");
    await installLibraryPair(sandbox);
    const engine = sandbox.launchEngine();
    openLibrary(engine);
    await findSkillRow("slides");
    expect(screen.getByRole("heading", { name: "AI tools" })).toBeVisible();
    await engine.setTargetEnabled("cursor", false);
    await fireEvent.focus(window);
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "AI tools" })).toBeNull()
    );
  });
});

describe("Skills added outside Loadout", () => {
  it("lists real Skills once per name with the AI tools they're in", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await installLibraryPair(sandbox);
    const own = {
      "SKILL.md": skillMarkdown("name: notes\ndescription: Take notes."),
    };
    await sandbox.seedTargetFolder("claude-code", "notes", own);
    await sandbox.seedTargetFolder("cursor", "notes", own);
    await sandbox.seedTargetFolder("claude-code", "drafts", {
      "README.md": "# Not a Skill",
    });
    await sandbox.seedTargetFolder("claude-code", "synced", {
      "team-skill/SKILL.md": "synced from claude.ai",
    });
    const user = openLibrary();
    const outside = within(
      await screen.findByRole("region", { name: "Added outside Loadout" })
    );
    expect(outside.getAllByRole("listitem")).toHaveLength(1);
    const row = outside.getByRole("listitem", {
      name: "notes, added outside Loadout",
    });
    expect(row).toHaveTextContent("Take notes.");
    expect(row).toHaveTextContent("Claude Code and Cursor");

    await user.type(screen.getByRole("searchbox"), "take");
    expect(shownSkills()).toEqual(["notes"]);
    await user.click(button("Clear search"));

    // Its own Skills wait until the user has said which ones it should get.
    await openTool(user, "Cursor");
    expect(
      screen.queryByRole("region", { name: "Added outside Loadout" })
    ).toBeNull();
    await user.click(screen.getByRole("radio", { name: /^Only the Skills/ }));
    await user.click(button("Continue"));
    expect(
      await screen.findByRole("region", { name: "Added outside Loadout" })
    ).toBeVisible();
  });
});

describe("searching", () => {
  it("matches a name, description or repository in either case", async () => {
    await installLibraryPair(sandbox);
    const user = openLibrary();
    const search = await screen.findByRole("searchbox", {
      name: "Search your Skills",
    });
    for (const query of ["PDF-T", "Merge", "ACME/doc"]) {
      await user.type(search, query);
      expect(shownSkills()).toEqual(["pdf-tools"]);
      await user.click(button("Clear search"));
      expect(search).toHaveValue("");
      expect(search).toHaveFocus();
      expect(shownSkills()).toEqual(["pdf-tools", "slides"]);
    }
  });

  it("keeps matching a Greek description as the search reaches a sigma", async () => {
    await sandbox.installSkill(
      "acme/notes",
      { "SKILL.md": skillMarkdown("name: notes\ndescription: ΠΡΟΣΟΧΗ") },
      []
    );
    const user = openLibrary();
    await user.type(await screen.findByRole("searchbox"), "προς");
    expect(shownSkills()).toEqual(["notes"]);
  });

  it("repeats a search with no matches as text and offers a way back", async () => {
    await installLibraryPair(sandbox);
    const user = openLibrary();
    const search = await screen.findByRole("searchbox");
    await user.type(search, "<b>xyz</b> & notes");
    expect(
      screen.getByRole("heading", {
        name: "No Skills match “<b>xyz</b> & notes”",
      })
    ).toBeVisible();
    expect(search).toHaveFocus();
    const main = within(screen.getByRole("main"));
    await user.click(main.getAllByRole("button", { name: "Clear search" })[1]!);
    expect(search).toHaveFocus();
    expect(shownSkills()).toEqual(["pdf-tools", "slides"]);
  });

  it("can still be cleared once the last Skill it found has left the Library", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const user = openLibrary();
    await user.type(await screen.findByRole("searchbox"), "pdf");
    const page = await openSkill(user, "pdf-tools");
    const remove = { name: /^Remove from Library/ };
    await user.click(within(page).getByRole("button", remove));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", remove));
    await user.click(
      await screen.findByRole("button", { name: "Clear search" })
    );
    expect(
      await screen.findByRole("heading", { name: "Your Library is empty" })
    ).toBeVisible();
  });

  it("announces the results once after each pause in typing, even for equal counts", async () => {
    await installLibraryPair(sandbox);
    openLibrary();
    const search = await screen.findByRole("searchbox");
    await waitForAnnouncer();
    const messages = observeAnnouncements();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await fireEvent.update(search, "p");
    await vi.advanceTimersByTimeAsync(200);
    await fireEvent.update(search, "pd");
    expect(shownSkills()).toEqual(["pdf-tools"]);
    await vi.advanceTimersByTimeAsync(299);
    expect(messages).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(messages).toEqual(["1 Skill shown."]);
    await fireEvent.update(search, "pdf");
    await vi.advanceTimersByTimeAsync(300);
    await fireEvent.update(search, "pdfx");
    await vi.advanceTimersByTimeAsync(300);
    expect(messages).toEqual([
      "1 Skill shown.",
      "1 Skill shown.",
      "No matching Skills.",
    ]);
  });

  it("drops a pending count when the user leaves the list", async () => {
    await installLibraryPair(sandbox);
    openLibrary();
    const search = await screen.findByRole("searchbox");
    await waitForAnnouncer();
    const messages = observeAnnouncements();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await fireEvent.update(search, "pd");
    await fireEvent.click(tab("Settings"));
    await fireEvent.click(tab("Library"));
    await vi.advanceTimersByTimeAsync(300);
    await fireEvent.update(search, "pdf");
    await fireEvent.click(button("pdf-tools"));
    await fireEvent.click(button("All Skills"));
    await vi.advanceTimersByTimeAsync(300);
    expect(messages).toEqual([]);
  });

  it("keeps the search and its results through a refresh that arrives late", async () => {
    await installLibraryPair(sandbox);
    const engine = sandbox.launchEngine();
    const captured = gate();
    const response = gate();
    let hold = false;
    const user = openLibrary({
      ...engine,
      async getLibraryOverview() {
        const overview = await engine.getLibraryOverview();
        if (hold) {
          captured.release();
          await response.waiting;
        }
        return overview;
      },
    });
    await findSkillRow("slides");
    await sandbox.installSkill("acme/notes", namedSkillFiles("notes"), []);
    hold = true;
    await fireEvent.focus(window);
    await captured.waiting;
    await user.type(screen.getByRole("searchbox"), "no");
    expect(shownSkills()).toEqual([]);
    response.release();
    await vi.waitFor(() => expect(shownSkills()).toEqual(["notes"]));
    expect(screen.getByRole("searchbox")).toHaveValue("no");
  });
});
