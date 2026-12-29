import userEvent, { type UserEvent } from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import type { CoreEngine } from "../../../core/api";
import type { CoreSandbox } from "../../../core/testing/core-sandbox";
import { findAddButton, findSkills } from "./loadout-queries";
import { renderLoadout } from "./render-loadout";

export function rowNames() {
  return screen
    .getAllByRole("listitem")
    .filter((row) => row.dataset.skill)
    .map((row) => row.getAttribute("aria-label"));
}

export function pendingRow(name: string) {
  return screen.findByRole("listitem", { name });
}

export function repositoryField() {
  return screen.getByRole("textbox", { name: "GitHub repository" });
}

// Finds a repository, ticks every new Skill in it and adds them.
export async function add(
  user: UserEvent,
  repository: string,
  ...tools: string[]
) {
  await findSkills(user, repository);
  await screen.findByRole("heading", { name: /\d+ new Skill/ });
  const all = screen.queryByRole("checkbox", { name: "Select all new Skills" });
  await user.click(
    all ??
      within(screen.getByRole("list", { name: "New Skills" })).getByRole(
        "checkbox"
      )
  );

  for (const name of tools) {
    await user.click(screen.getByRole("checkbox", { name }));
  }

  await user.click(await findAddButton());
}

export function openLoadout(engine: CoreEngine) {
  renderLoadout(engine);

  return userEvent.setup();
}

export function installSteps(sandbox: CoreSandbox) {
  function publishOne(repository: string, files: Record<string, string>) {
    sandbox.github.publish(repository, { files });
  }

  return { publishOne };
}
