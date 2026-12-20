import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { expect, it } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
  slidesFiles,
  skillMarkdown,
} from "../../../core/testing/skill-fixtures";
import { installLibraryPair } from "../testing/library-pair";
import { installWithMixedDrift } from "../testing/mixed-drift";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();
const button = (name: string) => screen.getByRole("button", { name });

it("starts with open repositories, keeping group and Skill disclosures independent", async () => {
  const user = userEvent.setup();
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
  await screen.findByRole("button", { name: "Collapse groups" });
  expect(screen.queryByRole("combobox", { name: "Group by" })).toBeNull();
  expect(
    screen.getByRole("combobox", { name: "Filter by AI tool" })
  ).toBeVisible();
  const headings = screen.getAllByRole("heading", { level: 2 });
  expect(headings).toHaveLength(2);
  expect(headings[0]).toHaveAccessibleName("Acme/tools 2 Skills");
  expect(headings[1]).toHaveAccessibleName("studio/tools 1 Skill");
  const rows = screen.getAllByRole("listitem");
  expect(rows[0]).toHaveAccessibleName("notes");
  expect(rows[1]).toHaveAccessibleName("slides");
  expect(rows[2]).toHaveAccessibleName("pdf-tools");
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

it("keeps update and attention counts per Skill when a repository opens", async () => {
  await installWithMixedDrift(sandbox);
  await sandbox.installSkill("acme/slides", slidesFiles, ["cursor"]);
  await sandbox.installSkill("acme/notes", namedSkillFiles("notes"), []);
  sandbox.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  sandbox.github.publish("acme/slides", { files: namedSkillFiles("slides") });
  const user = userEvent.setup();
  renderLoadout(sandbox.launchEngine());
  await user.click(
    await screen.findByRole("button", { name: "Collapse groups" })
  );
  await user.click(button("Check for Updates"));
  await screen.findByRole("button", { name: "Updates available 2" });
  expect(button("Needs attention 1")).toBeVisible();
  const summary = "acme/pdf-tools 1 Skill 1 update 1 needs attention";
  expect(button(summary)).toBeVisible();
  expect(button("acme/slides 1 Skill 1 update")).toBeVisible();
  expect(button("acme/notes 1 Skill")).toBeVisible();
  expect(screen.queryByRole("listitem")).toBeNull();
  await user.click(button("Expand groups"));
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(button(summary)).toBeVisible();
});

it("opens a collapsed destination for a new Skill and drops closed sections when they empty", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const user = userEvent.setup();
  const engine = sandbox.launchEngine();
  renderLoadout(engine);
  await user.click(
    await screen.findByRole("button", { name: "Collapse groups" })
  );
  await sandbox.installSkill("acme/tools", slidesFiles, []);
  await fireEvent.focus(window);
  await screen.findByRole("button", {
    name: "acme/tools 2 Skills",
    expanded: true,
  });
  expect(button("Expand slides")).toBeVisible();
  await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), []);
  await fireEvent.focus(window);
  await user.click(
    await screen.findByRole("button", { name: "studio/notes 1 Skill" })
  );
  await engine.removeSkillFromLibrary("notes");
  await fireEvent.focus(window);
  await screen.findByRole("button", { name: "All 2" });
  expect(button("Collapse groups")).toBeVisible();
});

it("respects a repository collapsed while a new Skill is being discovered", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const user = userEvent.setup();
  const engine = sandbox.launchEngine();
  const captured = gate();
  const response = gate();
  let hold = false;
  renderLoadout({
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
  const toggle = await screen.findByRole("button", {
    name: "acme/tools 1 Skill",
  });
  await sandbox.installSkill("acme/tools", slidesFiles, []);
  hold = true;
  await fireEvent.focus(window);
  await captured.waiting;
  await user.click(toggle);
  response.release();
  const group = await screen.findByRole("button", {
    name: "acme/tools 2 Skills",
  });
  expect(group).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("listitem")).toBeNull();
});

it("focuses the next collapsed repository after removing the last Skill in a group", async () => {
  await installLibraryPair(sandbox);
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
