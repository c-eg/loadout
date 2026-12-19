import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
  skillMarkdown,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { installWithMixedDrift } from "../testing/mixed-drift";
import {
  findDismissNotification,
  findSkill,
  findManagedSkillRow,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import {
  observeAnnouncements,
  politeRegion,
  waitForAnnouncer,
} from "../testing/announcements";

const sandbox = useCoreSandbox();

afterEach(() => {
  vi.useRealTimers();
});

async function finishCooldown() {
  vi.setSystemTime(Date.now() + 60_000);
  await fireEvent(window, new Event("focus"));
}

function button(name: string) {
  return screen.getByRole("button", { name });
}

async function installPair() {
  await sandbox.installSkill("acme/documents", pdfToolsFiles, []);
  await sandbox.installSkill("studio/presentations", slidesFiles, []);
}

async function warnAboutSlides() {
  await installPair();
  sandbox.github.publish("studio/presentations", {
    files: slidesFiles,
    private: true,
  });
  const user = userEvent.setup();
  renderLoadout(sandbox.launchEngine());
  await user.click(
    await screen.findByRole("button", { name: "Check for Updates" })
  );
  const inspect = await screen.findByRole("button", {
    name: "View affected Skills",
  });
  return { user, inspect };
}

describe("Library filters", () => {
  it("filters immediately but announces once after each pause in typing, even for equal counts", async () => {
    await installPair();
    renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    await waitForAnnouncer();
    const messages = observeAnnouncements();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    await fireEvent.update(search, "p");
    expect(button("All 2")).toBeVisible();
    await vi.advanceTimersByTimeAsync(200);
    await fireEvent.update(search, "pd");
    expect(button("All 1")).toBeVisible();
    await fireEvent.click(button("Collapse groups"));
    await vi.advanceTimersByTimeAsync(299);
    expect(messages).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(messages).toEqual(["1 managed Skill shown."]);

    await fireEvent.update(search, "pdf");
    await vi.advanceTimersByTimeAsync(300);
    expect(messages).toEqual([
      "1 managed Skill shown.",
      "1 managed Skill shown.",
    ]);
    await fireEvent.update(search, "pdfx");
    expect(screen.getByText("No managed Skills match “pdfx”")).toBeVisible();
    await vi.advanceTimersByTimeAsync(300);
    expect(messages).toEqual([
      "1 managed Skill shown.",
      "1 managed Skill shown.",
      "No matching managed Skills.",
    ]);
  });

  it("announces Target, status and clear actions immediately instead of a pending search count", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/documents", pdfToolsFiles, ["cursor"]);
    await sandbox.installSkill("studio/presentations", slidesFiles, []);
    renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    await waitForAnnouncer();
    const messages = observeAnnouncements();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await fireEvent.update(search, "pdf");
    await fireEvent.click(button("Clear search"));
    expect(messages).toEqual(["2 managed Skills shown."]);
    await fireEvent.update(search, "p");
    await fireEvent.update(
      screen.getByRole("combobox", { name: "Filter by Target" }),
      "cursor"
    );
    expect(messages.at(-1)).toBe("1 managed Skill shown.");
    await fireEvent.update(search, "pdf");
    await fireEvent.click(button("Needs attention 0"));
    expect(messages.at(-1)).toBe("No matching managed Skills.");
    await fireEvent.click(button("Clear filters"));
    expect(messages.at(-1)).toBe("2 managed Skills shown.");
    await vi.advanceTimersByTimeAsync(300);
    expect(messages).toEqual([
      "2 managed Skills shown.",
      "1 managed Skill shown.",
      "No matching managed Skills.",
      "2 managed Skills shown.",
    ]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("reads the latest result count after a confirmation delays speech", async () => {
    await installPair();
    renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    await waitForAnnouncer();
    const messages = observeAnnouncements();
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "requestAnimationFrame",
        "cancelAnimationFrame",
      ],
    });
    await fireEvent.update(search, "p");
    expect(button("All 2")).toBeVisible();
    await fireEvent.click(button("Expand pdf-tools"));
    await fireEvent.click(button("Remove from Library — pdf-tools"));
    const dialog = screen.getByRole("alertdialog");
    await vi.advanceTimersByTimeAsync(300);
    expect(messages).toEqual([]);
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove from Library" })
    );
    await screen.findByRole("button", { name: "All 1" });
    await vi.advanceTimersByTimeAsync(40);
    expect(messages).toEqual(["1 managed Skill shown."]);
  });

  it("drops pending search counts on navigation, Add Skill and inspection", async () => {
    await warnAboutSlides();
    const search = screen.getByRole("searchbox");
    await waitForAnnouncer();
    const messages = observeAnnouncements();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await fireEvent.update(search, "p");
    await fireEvent.click(button("Targets"));
    await fireEvent.click(button("Library"));
    await vi.advanceTimersByTimeAsync(300);
    expect(messages).toEqual([]);

    await fireEvent.update(search, "pd");
    await fireEvent.click(button("Add Skill"));
    await fireEvent.click(button("Cancel"));
    await vi.advanceTimersByTimeAsync(300);
    expect(messages).toEqual([]);

    await fireEvent.update(search, "pdf");
    await fireEvent.click(button("View affected Skills"));
    await vi.advanceTimersByTimeAsync(300);
    expect(messages).toEqual(["Showing 1 affected Skill."]);
  });

  it("inspects only the failed folder by keyboard and returns to a filtered Library", async () => {
    await installWithMixedDrift(sandbox);
    const engine = sandbox.launchEngine();
    const repository = "acme/decks";
    const charts = {
      "charts/SKILL.md": skillMarkdown(
        "name: charts\ndescription: Make charts."
      ),
    };
    sandbox.github.publish(repository, {
      files: { ...charts, "slides/SKILL.md": slidesFiles["SKILL.md"] },
    });
    const { skills } = await engine.previewSource(repository);
    await engine.installSkills(
      skills.map(({ source }) => ({ source, targetIds: [] }))
    );
    sandbox.github.publish(repository, { files: charts });
    const user = userEvent.setup();
    renderLoadout(engine);
    const search = await screen.findByRole("searchbox");
    await user.type(search, "pdf");
    const target = screen.getByRole("combobox", { name: "Filter by Target" });
    await user.selectOptions(target, "Cursor");
    await user.click(button("Needs attention 1"));
    await user.click(button("Expand pdf-tools"));
    await user.click(button("Check for Updates"));
    const inspect = await screen.findByRole("button", {
      name: "View affected Skills",
    });
    const main = screen.getByRole("main");
    main.scrollTop = 120;
    button("Remove from Library — pdf-tools").focus();
    await user.tab();
    expect(inspect).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(button("Show all Skills")).toHaveFocus();
    expect(politeRegion()).toHaveTextContent("Showing 1 affected Skill.");
    expect(main.scrollTop).toBe(0);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("listitem", { name: "slides" })).toBeVisible();
    expect(screen.getByText(/no folder at slides/)).toBeVisible();
    await user.keyboard("{Enter}");
    expect(politeRegion()).toHaveTextContent("Returned to the Library.");
    expect(search).toHaveValue("pdf");
    expect(target).toHaveDisplayValue("Cursor");
    expect(button("Needs attention 1")).toHaveAttribute("aria-pressed", "true");
    expect(button("Collapse pdf-tools")).toBeVisible();
    expect(main.scrollTop).toBe(120);
    expect(button("Remove from Library — pdf-tools")).toHaveFocus();
  });

  it("restores the focused collapsed group and its row details after inspecting a hidden failure", async () => {
    const { user, inspect } = await warnAboutSlides();
    const groupBy = screen.getByRole("combobox", { name: "Group by" });
    await user.selectOptions(groupBy, "Source folder");
    await user.click(button("Expand slides"));
    const group = button("studio/presentations 1 Skill");
    await user.click(group);
    await user.tab();
    expect(inspect).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(button("Collapse slides")).toBeVisible();
    expect(group).not.toBeVisible();
    await user.click(button("Collapse slides"));
    await user.click(button("Show all Skills"));
    expect(groupBy).toHaveDisplayValue("Source folder");
    expect(group).toHaveFocus();
    expect(group).toHaveAttribute("aria-expanded", "false");
    expect(button("Expand pdf-tools")).toBeVisible();
    await user.keyboard(" ");
    expect(button("Collapse slides")).toBeVisible();
  });

  it("returns to Clear filters after inspecting a failed Source from an empty managed search", async () => {
    const { user, inspect } = await warnAboutSlides();
    const search = screen.getByRole("searchbox");
    await user.type(search, "xyz");
    button("Clear filters").focus();
    await user.tab();
    expect(inspect).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(button("Show all Skills")).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    await user.keyboard("{Enter}");
    expect(button("Clear filters")).toHaveFocus();
    await user.keyboard(" ");
    expect(search).toHaveFocus();
    expect(button("All 2")).toBeVisible();
  });

  it("leaves inspection on recovery even when a different Source fails", async () => {
    await installPair();
    const slides = "studio/presentations";
    sandbox.github.publish(slides, { files: slidesFiles, private: true });
    vi.useFakeTimers({ toFake: ["Date"] });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    await user.type(search, "pdf");
    await user.click(button("Check for Updates"));
    await user.click(
      await screen.findByRole("button", { name: "View affected Skills" })
    );
    expect(button("Collapse slides")).toBeVisible();
    sandbox.github.publish(slides, { files: slidesFiles });
    sandbox.github.publish("acme/documents", {
      files: pdfToolsFiles,
      private: true,
    });
    await finishCooldown();
    await user.click(button("Check for Updates"));
    const inspect = await screen.findByRole("button", {
      name: "View affected Skills",
    });
    expect(
      screen.queryByRole("button", { name: "Show all Skills" })
    ).toBeNull();
    expect(search).toBeVisible();
    expect(search).toHaveValue("pdf");
    await user.click(inspect);
    expect(button("Collapse pdf-tools")).toBeVisible();
    expect(screen.queryByRole("listitem", { name: "slides" })).toBeNull();
  });

  it("keeps a recovered Skill out of an open inspection until the next warning is followed", async () => {
    await installPair();
    const slides = "studio/presentations";
    sandbox.github.publish(slides, { files: slidesFiles, private: true });
    sandbox.github.publish("acme/documents", {
      files: pdfToolsFiles,
      private: true,
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    renderLoadout(sandbox.launchEngine());
    const user = userEvent.setup();
    const search = await screen.findByRole("searchbox");
    await user.click(button("Check for Updates"));
    await screen.findByText(/2 Sources unavailable/);
    await user.click(button("Settings"));
    await user.click(button("View affected Skills"));
    expect(button("Show all Skills")).toHaveFocus();
    expect(screen.getAllByText("Source unavailable")).toHaveLength(2);
    await user.click(button("Collapse pdf-tools"));
    sandbox.github.publish(slides, { files: slidesFiles });
    await finishCooldown();
    await user.click(button("Check for Updates"));
    await screen.findByText(/1 Source unavailable/);
    expect(screen.queryByRole("listitem", { name: "slides" })).toBeNull();
    sandbox.github.publish(slides, { files: slidesFiles, private: true });
    await finishCooldown();
    await user.click(button("Check for Updates"));
    await screen.findByText(/2 Sources unavailable/);
    expect(screen.queryByRole("listitem", { name: "slides" })).toBeNull();
    await user.click(button("View affected Skills"));
    expect(button("Collapse slides")).toBeVisible();
    expect(button("Collapse pdf-tools")).toBeVisible();
    await user.click(button("Show all Skills"));
    expect(search).toHaveFocus();
  });

  it("retires the warning action when its last affected Skill is removed", async () => {
    const { user, inspect } = await warnAboutSlides();
    await user.click(button("Expand slides"));
    await user.click(button("Remove from Library — slides"));
    const dialog = screen.getByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Remove from Library" })
    );
    expect(await screen.findByRole("button", { name: "All 1" })).toBeVisible();
    expect(inspect).not.toBeInTheDocument();
    expect(screen.queryByText(/Source unavailable/)).toBeNull();
  });

  it("keeps the warning without offering a dead action during Add Skill", async () => {
    const { user } = await warnAboutSlides();
    await user.click(button("Add Skill"));
    expect(
      screen.queryByRole("button", { name: "View affected Skills" })
    ).toBeNull();
    expect(screen.getByText(/1 Source unavailable/)).toBeVisible();
    await user.click(button("Cancel"));
    expect(button("View affected Skills")).toBeVisible();
    await user.click(await findDismissNotification());
    await user.click(button("Add Skill"));
    await user.click(button("Cancel"));
    expect(screen.queryByText(/1 Source unavailable/)).toBeNull();
  });

  it("keeps inspection on cancel and reveals a newly added Skill on installation", async () => {
    const { user, inspect } = await warnAboutSlides();
    await user.type(screen.getByRole("searchbox"), "pdf");
    await user.click(button("Expand pdf-tools"));
    screen.getByRole("button", { name: /^Remove from Library/ }).focus();
    await user.tab();
    expect(inspect).toHaveFocus();
    await user.click(inspect);
    await user.click(button("Add Skill"));
    await user.click(button("Cancel"));
    expect(button("Collapse slides")).toBeVisible();
    sandbox.github.publish("acme/notes", {
      files: {
        "SKILL.md": skillMarkdown("name: notes\ndescription: Write notes."),
      },
    });
    await findSkill(user, "acme/notes");
    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );
    expect(await findManagedSkillRow("notes")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Library" })).toHaveFocus();
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(
      screen.queryByRole("button", { name: "Show all Skills" })
    ).toBeNull();
  });

  it("discards an old refresh and restores the filtered Library after retrying a failed removal reload", async () => {
    await installPair();
    sandbox.github.publish("studio/presentations", {
      files: slidesFiles,
      private: true,
    });
    const engine = sandbox.launchEngine();
    const captured = gate();
    const response = gate();
    let read: "normal" | "hold" | "fail" = "normal";
    renderLoadout({
      ...engine,
      async getLibraryOverview() {
        if (read === "fail") throw new Error("Cannot read Library");
        const overview = await engine.getLibraryOverview();
        if (read === "hold") {
          captured.release();
          await response.waiting;
        }
        return overview;
      },
    });
    const user = userEvent.setup();
    await user.type(await screen.findByRole("searchbox"), "pdf");
    await user.click(button("Expand pdf-tools"));
    await user.click(button("Check for Updates"));
    const inspect = await screen.findByRole("button", {
      name: "View affected Skills",
    });
    read = "hold";
    await fireEvent.focus(window);
    await captured.waiting;
    await user.click(inspect);
    await user.click(button("Remove from Library — slides"));
    read = "fail";
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Remove from Library",
      })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Cannot read Library"
    );
    read = "normal";
    response.release();
    await fireEvent.focus(window);
    expect(await screen.findByRole("searchbox")).toHaveValue("pdf");
    expect(button("Collapse pdf-tools")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Show all Skills" })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "View affected Skills" })
    ).toBeNull();
  });

  it("counts Drift only in the selected Target", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const target = await screen.findByRole("combobox", {
      name: "Filter by Target",
    });
    await user.click(button("Needs attention 1"));
    await user.selectOptions(target, "Claude Code");
    expect(button("Needs attention 0")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("listitem", { name: "pdf-tools" })).toBeNull();
    expect(target).toHaveFocus();
    await user.selectOptions(target, "Cursor");
    expect(screen.getByRole("listitem", { name: "pdf-tools" })).toBeVisible();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Group by" }),
      "Status"
    );
    expect(button("Needs attention 1 Skill")).toBeVisible();
    await user.click(button("All 1"));
    await user.click(button("Collapse groups"));
    expect(button("Needs attention 1 Skill 1 needs attention")).toBeVisible();
    await user.selectOptions(target, "Claude Code");
    expect(button("No action needed 1 Skill")).toHaveAttribute(
      "aria-expanded",
      "true"
    );
  });

  it("keeps matching a Greek description as the search reaches a sigma", async () => {
    await sandbox.installSkill(
      "acme/notes",
      {
        "SKILL.md": skillMarkdown("name: notes\ndescription: ΠΡΟΣΟΧΗ"),
      },
      []
    );
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    await user.type(search, "προς");
    expect(screen.getByRole("listitem", { name: "notes" })).toBeVisible();
  });

  it("echoes an unmatched managed Skill query as text and explains which fields are searched", async () => {
    await installPair();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    await user.type(search, "<b>xyz</b> & notes");
    expect(
      screen.getByRole("heading", {
        name: "No managed Skills match “<b>xyz</b> & notes”",
      })
    ).toBeVisible();
    expect(
      screen.getByText("Search by name, description or GitHub repository.")
    ).toBeVisible();
    expect(button("Clear filters")).toBeVisible();
    expect(search).toHaveFocus();
  });

  it("keeps Unmanaged Skills and their actions outside the managed search even with no matches", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    await installPair();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    const unmanaged = screen.getByRole("region", { name: "Unmanaged Skills" });
    expect(
      within(unmanaged).getByText(/outside your Library search/)
    ).toBeVisible();

    await user.type(search, "notes");
    expect(button("All 0")).toBeVisible();
    expect(button("Clear filters")).toBeVisible();
    expect(
      within(unmanaged).getByText(/outside your Library search/)
    ).toBeVisible();
    expect(button("Open folder for notes in Claude Code")).toBeEnabled();
    const remove = button("Remove notes from Claude Code");
    await user.click(remove);
    expect(
      screen.getByRole("alertdialog", {
        name: "Remove notes from Claude Code?",
      })
    ).toBeVisible();
    await user.keyboard("{Escape}");
    expect(remove).toHaveFocus();
    expect(search).toHaveValue("notes");
  });

  it("offers keyboard recovery when filters alone hide all managed Skills", async () => {
    await installPair();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    await user.click(button("Needs attention 0"));
    expect(
      screen.getByRole("heading", {
        name: "No managed Skills match your filters",
      })
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Collapse groups" })
    ).toBeNull();
    await user.tab();
    expect(button("Clear filters")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(search).toHaveFocus();
    expect(button("All 2")).toHaveAttribute("aria-pressed", "true");
    expect(button("Collapse groups")).toBeVisible();
  });

  it("clears all three filters from a no-match result", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/documents", pdfToolsFiles, ["cursor"]);
    await sandbox.installSkill("studio/presentations", slidesFiles, []);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    const target = screen.getByRole("combobox", { name: "Filter by Target" });
    await user.type(search, "pdf");
    await user.selectOptions(target, "Cursor");
    await user.click(screen.getByRole("button", { name: "Needs attention 0" }));
    expect(screen.getByText("No managed Skills match “pdf”")).toBeVisible();
    expect(screen.queryByText(/Your Library is empty/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Collapse groups" })
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(target).toHaveDisplayValue("All Targets");
    expect(
      screen.getByRole("button", { name: "All 2", pressed: true })
    ).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("expands and collapses visible rows while preserving hidden disclosures", async () => {
    await installPair();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    const click = (name: string) => user.click(button(name));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Group by" }),
      "None"
    );

    await click("Expand pdf-tools");
    await click("Expand all");
    expect(screen.getAllByRole("button", { expanded: true })).toHaveLength(2);
    await user.type(search, "slides");
    await click("Collapse all");
    await click("Clear search");
    expect(
      screen.getByRole("button", { name: "Collapse pdf-tools" })
    ).toBeVisible();
    await click("Collapse pdf-tools");
    await user.type(search, "slides");
    await click("Expand all");
    await click("Clear search");
    expect(
      screen.getByRole("button", { name: "Expand pdf-tools" })
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Collapse slides" })
    ).toBeVisible();
  });

  it("counts each Skill once per status within the search and enabled Target", async () => {
    await installWithMixedDrift(sandbox);
    await sandbox.installSkill("acme/slides", slidesFiles, ["cursor"]);
    sandbox.github.publish("acme/slides", {
      files: {
        "SKILL.md": skillMarkdown("name: slides\ndescription: New slides."),
      },
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const search = await screen.findByRole("searchbox");
    expect(button("All 2")).toHaveAttribute("aria-pressed", "true");
    expect(button("Updates available 0")).toBeVisible();
    await user.click(button("Check for Updates"));
    await user.click(
      await screen.findByRole("button", { name: "Updates available 1" })
    );
    expect(screen.getByRole("listitem", { name: "slides" })).toBeVisible();
    expect(screen.queryByRole("listitem", { name: "pdf-tools" })).toBeNull();
    await user.click(button("Needs attention 1"));
    expect(screen.getByRole("listitem", { name: "pdf-tools" })).toBeVisible();
    expect(screen.queryByRole("listitem", { name: "slides" })).toBeNull();
    await user.type(search, "acme");
    const target = screen.getByRole("combobox", { name: "Filter by Target" });
    await user.selectOptions(target, "Claude Code");
    expect(button("All 1")).toBeVisible();
    expect(button("Updates available 0")).toBeVisible();
    expect(button("Needs attention 1")).toHaveAttribute("aria-pressed", "true");
    await user.click(button("All 1"));
    expect(screen.queryByRole("listitem", { name: "slides" })).toBeNull();
    await user.selectOptions(target, "Cursor");
    expect(button("All 2")).toBeVisible();
    await user.type(search, "/s");
    expect(button("All 1")).toBeVisible();
    expect(button("Updates available 1")).toBeVisible();
    expect(button("Needs attention 0")).toBeVisible();
    expect(screen.getByRole("listitem", { name: "slides" })).toBeVisible();
  });

  it("labels the search for managed Skills and matches collapsed rows by name, description or Source repository", async () => {
    await installPair();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    const search = await screen.findByRole("searchbox", {
      name: "Search managed Skills",
    });
    expect(search).toHaveAttribute("placeholder", "Search managed Skills");
    for (const query of ["PDF-T", "Merge", "ACME/doc"]) {
      await user.type(search, query);
      expect(screen.getByRole("listitem", { name: "pdf-tools" })).toBeVisible();
      expect(screen.queryByRole("listitem", { name: "slides" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "Clear search" }));
      expect(search).toHaveValue("");
      expect(search).toHaveFocus();
      expect(screen.getByRole("listitem", { name: "slides" })).toBeVisible();
    }
  });
});
