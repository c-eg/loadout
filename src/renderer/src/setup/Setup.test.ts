import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import {
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import {
  expectToast,
  findAddButton,
  findPlace,
  findSkillRow,
  tab,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();
const setupHeading = { name: "Set up Loadout" };

function openLoadout(engine = sandbox.launchEngine()) {
  renderLoadout(engine);
  return userEvent.setup();
}

it("sets up AI tools and finds the first Skills in one go", async () => {
  await sandbox.installAiTool("claude-code");
  await sandbox.installAiTool("cursor");
  sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const user = openLoadout();
  const heading = await screen.findByRole("heading", setupHeading);
  expect(document.title).toBe("Set up Loadout — Loadout");
  // Nothing is chosen for the user, and there is nowhere else to go yet.
  const claude = screen.getByRole("checkbox", { name: "Claude Code" });
  expect(claude).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Cursor" })).not.toBeChecked();
  expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
  expect(
    screen.getByText(/^Found on this computer\. Loadout also works with/)
  ).toHaveTextContent("OpenAI Codex");

  await user.click(claude);
  await vi.waitFor(() => expect(claude).toBeChecked());
  expect(claude).toHaveFocus();
  expect(heading).toBeVisible();
  const find = screen.getByRole("button", { name: "Find Skills" });
  expect(find).toBeDisabled();
  await user.type(
    screen.getByRole("textbox", { name: "2. Find your first Skills" }),
    "acme/pdf-tools{Enter}"
  );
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
  await user.click(screen.getByRole("button", { name: "Skip for now" }));
  expect(screen.queryByRole("heading", setupHeading)).toBeNull();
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

it("notices an AI tool installed while it is open", async () => {
  openLoadout();
  await screen.findByRole("heading", setupHeading);
  expect(screen.queryByRole("checkbox")).toBeNull();
  await sandbox.installAiTool("cursor");
  await fireEvent.focus(window);
  expect(
    await screen.findByRole("checkbox", { name: "Cursor" })
  ).not.toBeChecked();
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
  expect(await findPlace("Cursor")).toBeVisible();
  expect(screen.queryByRole("heading", setupHeading)).toBeNull();
});

it("opens on the Library when it already has Skills", async () => {
  await sandbox.installSkill("acme/slides", slidesFiles, []);
  openLoadout();
  expect(await findSkillRow("slides")).toBeVisible();
  expect(screen.queryByRole("heading", setupHeading)).toBeNull();
});
