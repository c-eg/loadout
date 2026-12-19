import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within, waitFor } from "@testing-library/vue";
import { expect, it } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
  slidesFiles,
  skillMarkdown,
} from "../../../core/testing/skill-fixtures";
import { installWithMixedDrift } from "../testing/mixed-drift";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();
const button = (name: string) => screen.getByRole("button", { name });
const slidesSwitch = () =>
  screen.getByRole("switch", { name: /Claude Code.*slides/ });

async function collection() {
  await sandbox.installSkill("studio/tools", pdfToolsFiles, []);
  await sandbox.installSkill(
    "Acme/tools",
    {
      "guides/writing/slides/SKILL.md": slidesFiles["SKILL.md"],
    },
    []
  );
  await sandbox.installSkill(
    "acme/TOOLS",
    {
      "notes/SKILL.md": skillMarkdown("name: notes\ndescription: Write notes."),
    },
    []
  );
  renderLoadout(sandbox.launchEngine());
  return screen.findByRole("combobox", { name: "Group by" });
}

it("starts with open repositories, keeping group and Skill disclosures independent", async () => {
  const user = userEvent.setup();
  expect(await collection()).toHaveDisplayValue("Repository");
  const headings = screen.getAllByRole("heading", { level: 2 });
  expect(headings).toHaveLength(2);
  expect(headings[0]).toHaveAccessibleName("Acme/tools 2 Skills");
  expect(headings[1]).toHaveAccessibleName("studio/tools 1 Skill");
  const acme = within(headings[0]!).getByRole("button", { expanded: true });
  await user.click(button("Expand notes"));
  await user.click(acme);
  expect(acme).toHaveFocus();
  expect(acme).toHaveAttribute("aria-expanded", "false");
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(button("Expand pdf-tools")).toBeVisible();
  expect(button("All 3")).toBeVisible();
  await user.click(button("Expand groups"));
  expect(button("Collapse notes")).toBeVisible();
  expect(button("Expand slides")).toBeVisible();
  await user.click(button("Collapse groups"));
  expect(screen.queryByRole("listitem")).toBeNull();
  await user.click(button("Settings"));
  await user.click(button("Library"));
  expect(screen.queryByRole("listitem")).toBeNull();
  await user.type(screen.getByRole("searchbox"), "notes");
  expect(button("Acme/tools 1 Skill")).toBeVisible();
  expect(button("Collapse notes")).toBeVisible();
});

it("groups by parent folder and restores the alphabetical list without losing row or filter choices", async () => {
  const user = userEvent.setup();
  const groupBy = await collection();
  await user.click(button("Expand slides"));
  await user.type(screen.getByRole("searchbox"), "acme");
  await user.click(button("Collapse groups"));
  await user.selectOptions(groupBy, "Source folder");
  expect(button("Acme/tools 1 Skill")).toBeVisible();
  expect(button("Acme/tools/guides/writing 1 Skill")).toBeVisible();
  expect(button("Collapse slides")).toBeVisible();
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  await user.type(screen.getByRole("searchbox"), "xyz");
  await user.click(button("Clear filters"));
  expect(groupBy).toHaveDisplayValue("Source folder");
  expect(button("studio/tools 1 Skill")).toBeVisible();
  await user.selectOptions(groupBy, "None");
  expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
  const rows = screen.getAllByRole("listitem");
  expect(rows[0]).toHaveAccessibleName("notes");
  expect(rows[1]).toHaveAccessibleName("pdf-tools");
  expect(rows[2]).toHaveAccessibleName("slides");
  expect(button("Collapse slides")).toBeVisible();
  await user.click(button("Expand all"));
  expect(button("Collapse all")).toBeVisible();
});

async function installAcrossTargets() {
  await installWithMixedDrift(sandbox);
  await sandbox.installSkill("acme/slides", slidesFiles, ["cursor"]);
  await sandbox.installSkill("acme/notes", namedSkillFiles("notes"), []);
}

it("prioritizes Drift while counting overlapping updates and multiple drifted copies once", async () => {
  await installAcrossTargets();
  sandbox.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  sandbox.github.publish("acme/slides", { files: namedSkillFiles("slides") });
  const user = userEvent.setup();
  renderLoadout(sandbox.launchEngine());
  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Group by" }),
    "Status"
  );
  await user.click(button("Collapse groups"));
  await user.click(button("Check for Updates"));
  await screen.findByRole("button", { name: "Updates available 2" });
  expect(button("Needs attention 1")).toBeVisible();
  const headings = screen.getAllByRole("heading", { level: 2 });
  expect(headings[0]).toHaveAccessibleName(
    "Needs attention 1 Skill 1 update 1 needs attention"
  );
  expect(headings[1]).toHaveAccessibleName("Updates available 1 Skill");
  expect(headings[2]).toHaveAccessibleName("No action needed 1 Skill");
  expect(screen.getByRole("listitem")).toHaveAccessibleName("slides");
  await user.click(button("Expand groups"));
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(
    within(screen.getByRole("list", { name: "Needs attention" })).getByRole(
      "listitem"
    )
  ).toHaveAccessibleName("pdf-tools");
});

it("measures coverage across enabled Targets and follows a focused switch when its Skill moves", async () => {
  await installAcrossTargets();
  const user = userEvent.setup();
  renderLoadout(sandbox.launchEngine());
  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Group by" }),
    "Target coverage"
  );
  const headings = screen.getAllByRole("heading", { level: 2 });
  expect(headings[0]).toHaveAccessibleName("All Targets 1 Skill");
  expect(headings[1]).toHaveAccessibleName("Some Targets 1 Skill");
  expect(headings[2]).toHaveAccessibleName("No active Targets 1 Skill");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Filter by Target" }),
    "Cursor"
  );
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(2);
  expect(button("Some Targets 1 Skill")).toBeVisible();
  await user.click(button("Expand slides"));
  await user.click(slidesSwitch());
  await screen.findByRole("button", { name: "All Targets 2 Skills" });
  expect(slidesSwitch()).toBeChecked();
  await waitFor(() => expect(slidesSwitch()).toHaveFocus());
  await user.click(slidesSwitch());
  await screen.findByRole("button", { name: "Some Targets 1 Skill" });
  await user.click(button("All Targets 1 Skill"));
  await user.click(slidesSwitch());
  const closed = await screen.findByRole("button", {
    name: "All Targets 2 Skills 1 needs attention",
    expanded: false,
  });
  await waitFor(() => expect(closed).toHaveFocus());
});

it("opens a collapsed destination for a new Skill and drops closed sections when they empty", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const user = userEvent.setup();
  const engine = sandbox.launchEngine();
  renderLoadout(engine);
  const groupBy = await screen.findByRole("combobox", { name: "Group by" });
  await user.click(button("Collapse groups"));
  await sandbox.installSkill("acme/tools", slidesFiles, []);
  await fireEvent.focus(window);
  await screen.findByRole("button", {
    name: "acme/tools 2 Skills",
    expanded: true,
  });
  expect(button("Expand slides")).toBeVisible();
  await user.selectOptions(groupBy, "Target coverage");
  expect(button("No active Targets 2 Skills")).toBeVisible();
  await sandbox.enableTargets("cursor");
  await engine.setSkillActiveInTarget({
    skillName: "slides",
    targetId: "cursor",
    active: true,
  });
  await fireEvent.focus(window);
  await user.click(
    await screen.findByRole("button", { name: "All Targets 1 Skill" })
  );
  await engine.removeSkillFromLibrary("slides");
  await fireEvent.focus(window);
  await screen.findByRole("button", { name: "All 1" });
  expect(button("Collapse groups")).toBeVisible();
});

it("focuses the next collapsed repository after removing the last Skill in a group", async () => {
  await sandbox.installSkill("acme/documents", pdfToolsFiles, []);
  await sandbox.installSkill("studio/presentations", slidesFiles, []);
  const user = userEvent.setup();
  renderLoadout(sandbox.launchEngine());
  const next = await screen.findByRole("button", {
    name: "studio/presentations 1 Skill",
  });
  await user.click(next);
  await user.click(button("Expand pdf-tools"));
  await user.click(button("Remove from Library — pdf-tools"));
  const dialog = within(await screen.findByRole("alertdialog"));
  await user.click(dialog.getByRole("button", { name: "Remove from Library" }));
  await screen.findByRole("button", { name: "All 1" });
  expect(next).toHaveFocus();
  expect(next).toHaveAttribute("aria-expanded", "false");
});

it("keeps the grouping choice when the Library empties and fills again", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const engine = sandbox.launchEngine();
  const user = userEvent.setup();
  renderLoadout(engine);
  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Group by" }),
    "Status"
  );
  await user.click(button("Collapse groups"));
  await engine.removeSkillFromLibrary("pdf-tools");
  await fireEvent.focus(window);
  await screen.findByRole("heading", { name: "Get started with Skills" });
  await sandbox.installSkill("acme/tools", slidesFiles, []);
  await fireEvent.focus(window);
  expect(
    await screen.findByRole("combobox", { name: "Group by" })
  ).toHaveDisplayValue("Status");
  expect(button("No action needed 1 Skill")).toHaveAttribute(
    "aria-expanded",
    "true"
  );
  expect(button("Expand slides")).toBeVisible();
});
