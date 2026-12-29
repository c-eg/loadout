import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import {
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import {
  expectToast,
  findAddButton,
  findSideItem,
  findSkillRow,
  tab,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import { findSetup } from "../testing/setup-page";

const sandbox = useCoreSandbox();
const toolsHeading = { name: "Which AI tools should Loadout manage?" };
const skillsQuestion = { name: "Where are your first Skills?" };

let navigate: ReturnType<typeof renderLoadout>["navigate"];

function openLoadout(engine = sandbox.launchEngine()) {
  ({ navigate } = renderLoadout(engine));

  return userEvent.setup();
}

it("sets up AI tools and finds the first Skills in one go", async () => {
  await sandbox.installAiTool("claude-code");
  await sandbox.installAiTool("cursor");
  sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const user = openLoadout();
  const heading = await findSetup();
  expect(document.title).toBe("Set up Loadout — Loadout");
  // Nothing is chosen for the user, and there is nowhere else to go yet.
  const claude = within(screen.getByRole("region", toolsHeading)).getByRole(
    "checkbox",
    { name: "Claude Code" }
  );
  expect(claude).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Cursor" })).not.toBeChecked();
  expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();

  await user.click(claude);
  await vi.waitFor(() => expect(claude).toBeChecked());
  expect(claude).toHaveFocus();
  expect(heading).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.queryByRole("heading", toolsHeading)).toBeNull();
  expect(screen.getByRole("heading", skillsQuestion)).toBeVisible();
  expect(screen.getByRole("button", { name: "Find Skills" })).toBeDisabled();
  const repository = screen.getByRole("textbox", skillsQuestion);
  expect(repository).toHaveFocus();
  expect(repository).toHaveAccessibleDescription("Step 2 of 2");
  await user.type(repository, "acme/pdf-tools{Enter}");
  await user.click(await screen.findByRole("checkbox", { name: "pdf-tools" }));
  expect(
    screen.getByRole("textbox", { name: "GitHub repository" })
  ).toHaveValue("acme/pdf-tools");
  const tools = screen.getByRole("checkbox", { name: "Claude Code" });
  expect(tools).not.toBeChecked();
  expect(screen.queryByRole("checkbox", { name: "Cursor" })).toBeNull();
  await user.click(tools);
  await user.click(await findAddButton());
  await expectToast("Added pdf-tools to your Library.");
  expect(await findSkillRow("pdf-tools")).toHaveTextContent("Claude Code");
  expect(tab("Library")).toHaveAttribute("aria-current", "page");
});

it("can be skipped, leaving an empty Library to fill later", async () => {
  const user = openLoadout();
  expect(
    await screen.findByText(
      /^Loadout didn’t find any AI tools on this computer yet\./
    )
  ).toBeVisible();
  // There is no AI tool to tick, so there is nothing to skip yet.
  expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Skip" }));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  expect(
    screen.getByRole("heading", { name: "Your Library is empty" })
  ).toBeVisible();
  await user.click(
    within(screen.getByRole("main")).getByRole("button", { name: "Add Skills" })
  );
  expect(
    screen.getByRole("textbox", { name: "GitHub repository" })
  ).toHaveFocus();
});

it("offers to skip the AI tools until one is ticked", async () => {
  await sandbox.installAiTool("cursor");
  const user = openLoadout();
  const cursor = await screen.findByRole("checkbox", { name: "Cursor" });
  const onward = screen.getByRole("button", { name: "Skip" });
  expect(onward).toHaveClass("secondary-button");
  await user.click(cursor);
  await vi.waitFor(() => expect(onward).toHaveTextContent("Next"));
  expect(onward).toHaveClass("primary-button");
  await user.click(cursor);
  await vi.waitFor(() => expect(onward).toHaveTextContent("Skip"));
  await user.click(onward);
  expect(screen.getByRole("textbox", skillsQuestion)).toHaveFocus();
});

it("keeps both answers when the user goes back", async () => {
  await sandbox.installAiTool("cursor");
  const user = openLoadout();
  await user.click(await screen.findByRole("checkbox", { name: "Cursor" }));
  await user.click(await screen.findByRole("button", { name: "Next" }));
  await user.type(
    screen.getByRole("textbox", skillsQuestion),
    "acme/pdf-tools"
  );
  await user.click(screen.getByRole("button", { name: "Back" }));
  const heading = screen.getByRole("heading", toolsHeading);
  expect(heading).toHaveFocus();
  expect(heading).toHaveAccessibleDescription("Step 1 of 2");
  expect(screen.getByRole("checkbox", { name: "Cursor" })).toBeChecked();
  await user.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByRole("textbox", skillsQuestion)).toHaveValue(
    "acme/pdf-tools"
  );
});

it("saves a tick even if the user moves on first", async () => {
  await sandbox.installAiTool("cursor");
  const engine = sandbox.launchEngine();
  const saving = gate();
  const user = openLoadout({
    ...engine,
    async setTargetEnabled(...choice) {
      await saving.waiting;

      return engine.setTargetEnabled(...choice);
    },
  });
  await user.click(await screen.findByRole("checkbox", { name: "Cursor" }));
  await user.click(screen.getByRole("button", { name: "Skip" }));
  saving.release();
  await user.click(screen.getByRole("button", { name: "Back" }));
  await vi.waitFor(() =>
    expect(screen.getByRole("checkbox", { name: "Cursor" })).toBeChecked()
  );
  expect(screen.getByRole("button", { name: "Next" })).toBeVisible();
});

it("notices an AI tool installed while it is open", async () => {
  openLoadout();
  await findSetup();
  expect(screen.queryByRole("checkbox")).toBeNull();
  await sandbox.installAiTool("cursor");
  await fireEvent.focus(window);
  expect(
    await screen.findByRole("checkbox", { name: "Cursor" })
  ).not.toBeChecked();
});

it("offers every AI tool at once when it finds more than five", async () => {
  for (const id of [
    "claude-code",
    "cursor",
    "codex",
    "github-copilot",
  ] as const) {
    await sandbox.installAiTool(id);
  }

  const engine = sandbox.launchEngine();
  const user = openLoadout();
  await screen.findByRole("checkbox", { name: "Cursor" });
  expect(screen.queryByRole("checkbox", { name: /^All/ })).toBeNull();

  for (const folder of [".gemini/config", ".config/opencode"]) {
    await mkdir(join(sandbox.homeDir, folder), { recursive: true });
  }

  await fireEvent.focus(window);
  const every = await screen.findByRole("checkbox", { name: "All 6 tools" });
  expect(every).not.toBeChecked();
  await user.click(screen.getByRole("checkbox", { name: "Cursor" }));
  await vi.waitFor(() => expect(every).toBePartiallyChecked());
  await user.click(every);
  await vi.waitFor(() => expect(every).toBeChecked());

  async function managed() {
    return (await engine.listTargets()).filter(({ enabled }) => enabled).length;
  }

  expect(await managed()).toBe(6);
  await user.click(every);
  await vi.waitFor(() => expect(every).not.toBeChecked());
  expect(await managed()).toBe(0);
});

it("explains why it can't manage a paused AI tool", async () => {
  await sandbox.installAiTool("claude-code");
  openLoadout(sandbox.launchEngineWithOpenCodeClash("claude-code"));
  const paused = await screen.findByRole("listitem", { name: "Claude Code" });
  expect(paused).toHaveTextContent("Paused");
  expect(paused).toHaveTextContent(/so Loadout won't add Skills to either/);
  expect(screen.queryByRole("checkbox", { name: "Claude Code" })).toBeNull();
  expect(screen.getByRole("button", { name: "Next" })).toBeVisible();
});

it("moves focus on when the AI tool under it goes away", async () => {
  await sandbox.installAiTool("claude-code");
  await sandbox.installAiTool("cursor");
  openLoadout();
  const cursor = await screen.findByRole("checkbox", { name: "Cursor" });
  cursor.focus();
  await sandbox.hideAiTool("cursor");
  await fireEvent.focus(window);
  await vi.waitFor(() => expect(cursor).not.toBeInTheDocument());
  expect(screen.getByRole("heading", toolsHeading)).toHaveFocus();
});

it("keeps focus and the step when the user returns to it from Settings", async () => {
  const user = openLoadout();
  await findSetup();
  navigate("settings");
  await user.click(await screen.findByRole("button", { name: "Library" }));
  expect(screen.getByRole("heading", toolsHeading)).toHaveFocus();

  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.type(screen.getByRole("textbox", skillsQuestion), "acme/slides");
  navigate("settings");
  await user.click(await screen.findByRole("button", { name: "Library" }));
  expect(screen.getByRole("heading", skillsQuestion)).toHaveFocus();
  expect(screen.getByRole("textbox", skillsQuestion)).toHaveValue(
    "acme/slides"
  );
});

it("explains once that the Library can't be read again", async () => {
  await sandbox.installAiTool("cursor");
  const engine = sandbox.launchEngine();
  let failing = false;
  const user = openLoadout({
    ...engine,
    async getLibraryOverview() {
      if (failing) {
        throw new Error("the disk is full");
      }

      return engine.getLibraryOverview();
    },
  });
  const cursor = await screen.findByRole("checkbox", { name: "Cursor" });
  failing = true;
  await user.click(cursor);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Loadout couldn't open your Library: the disk is full"
  );
  expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName(
    toolsHeading.name
  );
});

it("explains an AI tool it couldn't turn on", async () => {
  await sandbox.installAiTool("cursor");
  const user = openLoadout({
    ...sandbox.launchEngine(),
    setTargetEnabled: () => Promise.reject(new Error("the disk is full")),
  });
  const cursor = await screen.findByRole("checkbox", { name: "Cursor" });
  await user.click(cursor);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Loadout couldn't save your choice for Cursor: the disk is full"
  );
  expect(cursor).not.toBeChecked();
});

it("stays out of the way once there is anything to show", async () => {
  await sandbox.enableTargets("cursor");
  openLoadout();
  expect(await findSideItem("Cursor")).toBeVisible();
  expect(screen.queryByRole("heading", toolsHeading)).toBeNull();
});

it("opens on the Library when it already has Skills", async () => {
  await sandbox.installSkill("acme/slides", slidesFiles, []);
  openLoadout();
  expect(await findSkillRow("slides")).toBeVisible();
  expect(screen.queryByRole("heading", toolsHeading)).toBeNull();
});
