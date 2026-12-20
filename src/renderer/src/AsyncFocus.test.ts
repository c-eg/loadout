import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/vue";
import { expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../core/testing/core-sandbox";
import { gate } from "../../core/testing/gate";
import {
  pdfToolsFiles,
  revisedPdfToolsFiles,
  slidesFiles,
} from "../../core/testing/skill-fixtures";
import { findSkill, reviewInstallation } from "./testing/loadout-queries";
import { installWithMixedDrift } from "./testing/mixed-drift";
import { renderLoadout } from "./testing/render-loadout";

const sandbox = useCoreSandbox();

function expectBusy(control: HTMLElement) {
  expect(control).toBeEnabled();
  expect(control).toHaveAttribute("aria-disabled", "true");
}

function button(name: string | RegExp) {
  return screen.getByRole("button", { name });
}

it("keeps the saved frequency and switch while Settings is saving", async () => {
  const user = userEvent.setup();
  const pending = gate();
  const engine = sandbox.launchEngine();
  const save = vi.fn<typeof engine.setUpdateSettings>(async (settings) => {
    await pending.waiting;
    return engine.setUpdateSettings(settings);
  });
  renderLoadout({ ...engine, setUpdateSettings: save });
  await user.click(button("Settings"));
  const frequency = await screen.findByRole("combobox", {
    name: "Update check frequency",
  });
  const toggle = screen.getByRole("switch", { name: "Auto-apply updates" });
  await user.selectOptions(frequency, "Manual");
  expectBusy(frequency);
  expect(frequency).toHaveFocus();
  await user.selectOptions(frequency, "Every 6 hours");
  expect(frequency).toHaveDisplayValue("Daily");
  expectBusy(toggle);
  await user.click(toggle);
  expect(toggle).not.toBeChecked();
  expect(save).toHaveBeenCalledTimes(1);
  pending.release();
  await waitFor(() => expect(frequency).toHaveDisplayValue("Manual"));
  expect(toggle).toHaveFocus();
});

it("keeps a Target switch focused and blocks the actions menu while saving", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
  await sandbox.installAiTool("claude-code");
  const user = userEvent.setup();
  const pending = gate();
  const engine = sandbox.launchEngine();
  renderLoadout({
    ...engine,
    async setTargetEnabled(...args) {
      await pending.waiting;
      return engine.setTargetEnabled(...args);
    },
  });
  await user.click(button("AI Tools"));
  const toggle = await screen.findByRole("switch", {
    name: "Manage Skills for Claude Code",
  });
  await user.click(toggle);
  expectBusy(toggle);
  expect(toggle).toHaveFocus();
  await user.keyboard(" ");
  expect(toggle).not.toBeChecked();
  const menu = button(/More actions for Cursor/);
  expectBusy(menu);
  await user.click(menu);
  await user.keyboard("{ArrowDown}");
  expect(screen.queryByRole("menu")).toBeNull();
  pending.release();
  await waitFor(() => expect(toggle).toBeChecked());
  expect(menu).toHaveFocus();
});

it("moves from GitHub sign-in to Cancel, then lets the user copy before opening the browser", async () => {
  const user = userEvent.setup();
  const pending = gate();
  const engine = sandbox.launchEngine();
  renderLoadout({
    ...engine,
    async startGitHubSignIn() {
      await pending.waiting;
      return engine.startGitHubSignIn();
    },
  });
  await user.click(button("Settings"));
  await user.click(
    await screen.findByRole("button", { name: "Sign in with GitHub" })
  );
  expect(button("Cancel")).toHaveFocus();
  pending.release();
  expect(
    await screen.findByRole("button", { name: "Copy code" })
  ).toHaveFocus();
  await user.tab();
  expect(button("Open GitHub in browser")).toHaveFocus();
  await user.click(button("Cancel"));
  await screen.findByText(/sign-in cancelled/i);
  expect(screen.getByRole("heading", { name: "GitHub" })).toHaveFocus();
});

it("guards the Library while a Managed Skill switch is saving", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
  await sandbox.seedTargetFolder("cursor", "notes", pdfToolsFiles);
  const user = userEvent.setup();
  const pending = gate();
  const engine = sandbox.launchEngine();
  const check = vi.fn<typeof engine.checkForUpdates>(engine.checkForUpdates);
  const open = vi.fn<typeof engine.openUnmanagedSkillFolder>(
    engine.openUnmanagedSkillFolder
  );
  renderLoadout({
    ...engine,
    checkForUpdates: check,
    openUnmanagedSkillFolder: open,
    async setSkillActiveInTarget(change) {
      await pending.waiting;
      return engine.setSkillActiveInTarget(change);
    },
  });
  await user.click(
    await screen.findByRole("button", { name: "Expand pdf-tools" })
  );
  const toggle = screen.getByRole("switch", { name: /Cursor/ });
  await user.click(toggle);
  expectBusy(toggle);
  expect(toggle).toHaveFocus();
  await user.keyboard(" ");
  expect(toggle).not.toBeChecked();
  for (const name of [
    /^Remove from Library/,
    /^Open folder/,
    "Add Skill",
    "Check for Updates",
  ]) {
    const action = button(name);
    expectBusy(action);
    await user.click(action);
  }
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(check).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  pending.release();
  await waitFor(() => expect(toggle).toBeChecked());
  expect(button("Check for Updates")).toHaveFocus();
});

it("holds focus through a failed Find Skill, then moves to the preview on retry", async () => {
  const user = userEvent.setup();
  const pending = gate();
  const retry = gate();
  const engine = sandbox.launchEngine();
  const preview = vi
    .fn<typeof engine.previewSource>(engine.previewSource)
    .mockImplementationOnce(async () => {
      await pending.waiting;
      throw new Error("Offline");
    })
    .mockImplementationOnce(async (source) => {
      await retry.waiting;
      return engine.previewSource(source);
    });
  sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  renderLoadout({ ...engine, previewSource: preview });
  await user.click(
    await screen.findByRole("button", { name: "Add to Library" })
  );
  const input = screen.getByRole("textbox", { name: "GitHub repository" });
  await user.type(input, "acme/pdf-tools");
  await user.tab();
  await user.keyboard("{Enter}");
  const find = button("Find Skill");
  expectBusy(find);
  expect(find).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(preview).toHaveBeenCalledTimes(1);
  expectBusy(input);
  await user.type(input, "-changed");
  expect(input).toHaveValue("acme/pdf-tools");
  expect(input).toHaveFocus();
  pending.release();
  await screen.findByRole("alert");
  expect(input).toHaveFocus();
  await user.keyboard("{Enter}");
  await user.tab();
  expect(find).toHaveFocus();
  retry.release();
  expect(
    await screen.findByRole("heading", { name: "Choose Skills and AI tools" })
  ).toHaveFocus();
});

it("guards the review during final checks and hands focus to the incoming Skill and then the installed row", async () => {
  const user = userEvent.setup();
  await sandbox.enableTargets("claude-code", "cursor");
  await sandbox.seedTargetFolder("cursor", "pdf-tools", {
    "SKILL.md": "local",
  });
  sandbox.github.publish("acme/tools", {
    files: {
      "pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
      "slides/SKILL.md": slidesFiles["SKILL.md"],
    },
  });
  const pending = gate();
  const preflight = gate();
  let submitting = false;
  const engine = sandbox.launchEngine();
  renderLoadout({
    ...engine,
    async findUnmanagedCollisions(names, targets) {
      if (submitting) await preflight.waiting;
      return engine.findUnmanagedCollisions(names, targets);
    },
    async installSkills(requests) {
      await pending.waiting;
      return engine.installSkills(requests);
    },
  });
  await findSkill(user, "acme/tools");
  const skill = await screen.findByRole("checkbox", { name: "pdf-tools" });
  expect(
    screen.getByRole("heading", { name: "Choose Skills and AI tools" })
  ).toHaveFocus();
  await user.click(skill);
  const claude = screen.getByRole("checkbox", { name: "Claude Code" });
  await user.click(claude);
  await reviewInstallation(user);
  expect(
    screen.getByRole("heading", { name: "Keep or overwrite this Skill?" })
  ).toHaveFocus();
  const replace = screen.getByRole("checkbox", {
    name: "pdf-tools, replace in Cursor",
  });
  await user.click(replace);
  const install = button("Install and replace 1 folder");
  submitting = true;
  await user.click(install);
  expectBusy(install);
  expect(install).toHaveFocus();
  for (const name of ["Back", "Select", "Cancel"]) {
    const action = button(name);
    expectBusy(action);
    await user.click(action);
    expect(install).toBeVisible();
  }
  const replaceAll = screen.getByRole("checkbox", {
    name: "Replace all in Cursor",
  });
  for (const choice of [replaceAll, replace]) {
    expectBusy(choice);
    await user.click(choice);
    expect(choice).toBeChecked();
  }
  preflight.release();
  expect(
    await screen.findByRole("listitem", { name: "Installing pdf-tools" })
  ).toHaveFocus();
  expect(button("Add Skill")).toBeEnabled();
  pending.release();
  expect(
    await screen.findByRole("button", { name: "Expand pdf-tools" })
  ).toHaveFocus();
});

it("returns to the Add Skill button on cancel in empty and populated Libraries", async () => {
  const user = userEvent.setup();
  const engine = sandbox.launchEngine();
  const { unmount } = renderLoadout(engine);
  async function cancel(name: string) {
    await user.click(await screen.findByRole("button", { name }));
    await user.click(button("Cancel"));
    expect(button(name)).toHaveFocus();
  }
  await cancel("Add to Library");
  unmount();
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
  renderLoadout(engine);
  await cancel("Add Skill");
});

it.each(["Update", "Update All", "Collapse groups"])(
  "hands off focus when an update removes or disables %s",
  async (action) => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    sandbox.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
    const engine = sandbox.launchEngine();
    await engine.checkForUpdates();
    const user = userEvent.setup();
    const pending = gate();
    renderLoadout({
      ...engine,
      async updateSkills(requests) {
        await pending.waiting;
        return engine.updateSkills(requests);
      },
    });
    const row = await screen.findByRole("listitem", { name: "pdf-tools" });
    if (action === "Collapse groups")
      await user.click(button("Updates available 1"));
    const update = within(row).getByRole("button", { name: /^Update/ });
    const all = button("Update All");
    const trigger = action === "Update All" ? all : update;
    await user.click(trigger);
    expect(trigger).toHaveFocus();
    expectBusy(update);
    expectBusy(all);
    if (action === "Collapse groups") button("Collapse groups").focus();
    pending.release();
    await waitFor(() => expect(trigger).not.toBeInTheDocument());
    const destination =
      action === "Update"
        ? button("Expand pdf-tools")
        : screen.getByRole("heading", { name: "Library" });
    expect(destination).toHaveFocus();
  }
);

it.each(["Managed", "Unmanaged"])(
  "returns to the %s Skill trigger on Escape and the next row on removal",
  async (kind) => {
    const managed = kind === "Managed";
    await sandbox.enableTargets("cursor");
    if (managed) {
      await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
      await sandbox.installSkill("acme/slides", slidesFiles, []);
    } else {
      await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsFiles);
      await sandbox.seedTargetFolder("cursor", "slides", slidesFiles);
    }
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const first = within(
      await screen.findByRole("listitem", { name: /^pdf-tools/ })
    );
    const second = within(screen.getByRole("listitem", { name: /^slides/ }));
    if (managed)
      await user.click(first.getByRole("button", { name: /^Expand/ }));
    const trigger = first.getByRole("button", { name: /^Remove/ });
    await user.click(trigger);
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
    await user.keyboard("{Enter}");
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: /^Remove/ }));
    await waitFor(() => expect(trigger).not.toBeInTheDocument());
    expect(
      second.getByRole("button", { name: managed ? /^Expand/ : /^Open folder/ })
    ).toHaveFocus();
  }
);

it.each(["Restore", "Discard changes", "navigate away"])(
  "resolves Drift without losing or stealing focus: %s",
  async (action) => {
    await installWithMixedDrift(sandbox);
    const user = userEvent.setup();
    const pending = gate();
    const engine = sandbox.launchEngine();
    renderLoadout({
      ...engine,
      async restoreTargetCopy(request) {
        await pending.waiting;
        return engine.restoreTargetCopy(request);
      },
    });
    await user.click(
      await screen.findByRole("button", { name: "Expand pdf-tools" })
    );
    const discard = action === "Discard changes";
    const trigger = button(discard ? /^Discard changes/ : /^Restore/);
    await user.click(trigger);
    if (discard)
      await user.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: /^Discard changes/,
        })
      );
    expectBusy(trigger);
    expect(trigger).toHaveFocus();
    if (action === "navigate away") await user.click(button("Settings"));
    pending.release();
    await waitFor(() => expect(trigger).not.toBeInTheDocument());
    expect(
      button(action === "navigate away" ? "Settings" : "Collapse pdf-tools")
    ).toHaveFocus();
  }
);

it("leaves focus in Settings when a delayed installation completes", async () => {
  sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const user = userEvent.setup();
  const pending = gate();
  const engine = sandbox.launchEngine();
  renderLoadout({
    ...engine,
    async installSkills(requests, onProgress) {
      onProgress?.({ kind: "downloading", skillIndex: 0, downloadedFiles: 1 });
      await pending.waiting;
      return engine.installSkills(requests);
    },
  });
  await findSkill(user, "acme/pdf-tools");
  await reviewInstallation(user);
  const install = await screen.findByRole("button", { name: "Add to Library" });
  await user.click(install);
  await user.click(button("Settings"));
  const frequency = await screen.findByRole("combobox", {
    name: "Update check frequency",
  });
  frequency.focus();
  expect(
    await screen.findByRole("progressbar", { name: "Installing pdf-tools" })
  ).toHaveAttribute("value", "1");
  pending.release();
  await screen.findByText("Added pdf-tools to your Library.");
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(frequency).toHaveFocus();
});

it("hands off to the Targets heading if a failed change loses its switch", async () => {
  await sandbox.installAiTool("claude-code");
  const engine = sandbox.launchEngine();
  const user = userEvent.setup();
  renderLoadout({
    ...engine,
    async setTargetEnabled() {
      await sandbox.hideAiTool("claude-code");
      throw new Error("Tool removed");
    },
  });
  await user.click(button("AI Tools"));
  await user.click(
    await screen.findByRole("switch", { name: "Manage Skills for Claude Code" })
  );
  await screen.findByRole("alert");
  expect(screen.getByRole("heading", { name: "AI Tools" })).toHaveFocus();
});
