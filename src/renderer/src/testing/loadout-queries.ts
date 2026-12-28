import type { UserEvent } from "@testing-library/user-event";
import { fireEvent, screen, waitFor, within } from "@testing-library/vue";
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

export function tab(name: "Library" | "Settings" | "Menu") {
  return within(screen.getByRole("navigation", { name: "Main" })).getByRole(
    "button",
    { name: new RegExp(`^${name}`) }
  );
}

// The side list, where each name is followed by how many Skills it has.
export async function findPlace(name: string) {
  const side = await screen.findByRole("navigation", {
    name: "Skills by AI tool",
  });
  return within(side).findByRole("button", { name: new RegExp(`^${name}`) });
}

export async function openTool(user: UserEvent, name: string) {
  await user.click(await findPlace(name));
}

// Updates is a page of the Library. Without a user, it leaves timers alone.
export async function showUpdates(user?: UserEvent) {
  const click = (button: HTMLElement) =>
    user ? user.click(button) : fireEvent.click(button);
  if (tab("Library").getAttribute("aria-current") !== "page")
    await click(tab("Library"));
  await click(await findPlace("Updates"));
}

// Rows on Add Skills and Updates carry the same names.
export function findSkillRow(name: string) {
  return waitFor(() => {
    const row = screen
      .getAllByRole("listitem", { name })
      .find((item) => item.dataset.skill === name);
    expect(row).toBeVisible();
    return row!;
  });
}

export async function openSkill(user: UserEvent, name: string) {
  const [row] = await screen.findAllByRole("listitem", {
    name: new RegExp(`^${name}(, added outside Loadout)?$`),
  });
  await user.click(
    within(row!).getByRole("button", { name: new RegExp(`^${name}`) })
  );
  return screen.findByRole("article", { name });
}

// The page a first launch opens on.
export function findSetup() {
  return screen.findByRole("heading", {
    level: 1,
    name: "Which AI tools should Loadout manage?",
  });
}

// A first launch asks for the repository on its own page.
export async function findSkills(user: UserEvent, repository: string) {
  const start = await screen.findByRole("button", {
    name: /^(Add Skills|Next|Skip)$/,
  });
  await user.click(start);
  await user.type(
    screen.getByRole("textbox", {
      name: /^(GitHub repository|Where are your first Skills\?)$/,
    }),
    repository
  );
  await user.click(screen.getByRole("button", { name: "Find Skills" }));
}

// The folders in every AI tool are checked before anything can be added.
export function findAddButton(name: string | RegExp = /^Add \d+ Skill/) {
  return waitFor(() => {
    const button = screen.getByRole("button", { name });
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-disabled", "true");
    return button;
  });
}

/**
 * Switches snap back on click and flip only once the change reloads, so the
 * switch reaching `state` marks the change as landed.
 */
export async function waitForSwitch(
  name: string,
  state: "on" | "off",
  container: HTMLElement = document.body
) {
  await vi.waitFor(() => {
    const toggle = within(container).getByRole("switch", { name });
    if (state === "on") expect(toggle).toBeChecked();
    else expect(toggle).not.toBeChecked();
  });
}
