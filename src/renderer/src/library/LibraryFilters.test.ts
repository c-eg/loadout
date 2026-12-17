import userEvent from "@testing-library/user-event";
import { screen } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
  skillMarkdown,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { installWithMixedDrift } from "../testing/mixed-drift";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();

function button(name: string) {
  return screen.getByRole("button", { name });
}

async function installPair() {
  await sandbox.installSkill("acme/documents", pdfToolsFiles, []);
  await sandbox.installSkill("studio/presentations", slidesFiles, []);
}

describe("Library filters", () => {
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
    expect(screen.getByText("No Skills match your filters.")).toBeVisible();
    expect(screen.queryByText(/Your Library is empty/)).toBeNull();
    expect(screen.getByRole("button", { name: "Expand all" })).toBeDisabled();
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

  it("searches collapsed Skills by name, description or Source and clears in one click", async () => {
    await installPair();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    const search = await screen.findByRole("searchbox", {
      name: "Search Skills",
    });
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
