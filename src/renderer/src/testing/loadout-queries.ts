import userEvent, { type UserEvent } from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/vue";
import { expect, vi } from "vitest";

export function findDismissNotification() {
  return screen.findByRole("button", { name: /^Dismiss notification: / });
}

export async function expectToast(message: string) {
  const notifications = within(
    await screen.findByRole("region", { name: "Notifications" })
  );
  expect(await notifications.findByText(message)).toBeVisible();
  expect(within(screen.getByRole("main")).queryByText(message)).toBeNull();
}

export async function findSkill(user: UserEvent, sourceInput: string) {
  await user.click(
    await screen.findByRole("button", {
      name: /^Add (Skill|your first Skill|to Library)$/,
    })
  );
  await user.type(
    screen.getByRole("textbox", { name: "GitHub repository" }),
    sourceInput
  );
  await user.click(screen.getByRole("button", { name: "Find Skill" }));
}

export async function reviewInstallation(user: UserEvent) {
  const review = await waitFor(() => {
    const button = screen.getByRole("button", {
      name: /^Review (installation|folders)$/,
    });
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-disabled", "true");
    return button;
  });
  await user.click(review);
}

/**
 * Scoped to the Library's Managed Skills because the Add Skill picker also
 * labels its choices with Skill names.
 */
export async function findManagedSkillRow(name: string) {
  return within(
    await screen.findByRole("group", { name: "Managed Skills" })
  ).findByRole("listitem", { name });
}

export async function expandManagedSkillRow(name: string) {
  const row = await findManagedSkillRow(name);
  await userEvent.click(
    within(row).getByRole("button", { name: `Expand ${name}` })
  );
  return row;
}

export function managedSkillDetails(disclosure: HTMLElement) {
  const id = disclosure.getAttribute("aria-controls");
  if (!id) throw new Error("Skill disclosure is missing aria-controls");
  const details = document.getElementById(id);
  if (!details)
    throw new Error(`Skill disclosure references missing details #${id}`);
  return details;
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
