import userEvent, { type UserEvent } from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import { expect, vi } from "vitest";

export async function findSkill(user: UserEvent, sourceInput: string) {
  await user.click(
    await screen.findByRole("button", { name: /^Add (your first )?Skill$/ })
  );
  await user.type(
    screen.getByRole("textbox", { name: "GitHub repository" }),
    sourceInput
  );
  await user.click(screen.getByRole("button", { name: "Find Skill" }));
}

/**
 * Scoped to the Library's Skills list because the Add Skill picker also
 * labels its choices with Skill names.
 */
export async function findManagedSkillRow(name: string) {
  return within(await screen.findByRole("list", { name: "Skills" })).findByRole(
    "listitem",
    { name }
  );
}

export async function expandManagedSkillRow(name: string) {
  const row = await findManagedSkillRow(name);
  await userEvent.click(
    within(row).getByRole("button", { name: `Expand ${name}` })
  );
  return row;
}

/**
 * Target switches snap back on click and flip only once the change reloads,
 * so the switch reaching `state` marks the change as landed.
 */
export async function waitForSwitch(
  name: string,
  state: "on" | "off",
  container: HTMLElement = document.body
) {
  await vi.waitFor(() => {
    const targetSwitch = within(container).getByRole("switch", { name });
    if (state === "on") {
      expect(targetSwitch).toBeChecked();
    } else {
      expect(targetSwitch).not.toBeChecked();
    }
  });
}
