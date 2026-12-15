import { screen, waitFor, within } from "@testing-library/vue";
import { expect } from "vitest";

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

/**
 * Target switches snap back on click and flip only once the change reloads,
 * so the switch reaching `state` marks the change as landed.
 */
export async function waitForSwitch(
  name: string,
  state: "on" | "off",
  container: HTMLElement = document.body
) {
  await waitFor(
    () => {
      const targetSwitch = within(container).getByRole("switch", { name });
      if (state === "on") {
        expect(targetSwitch).toBeChecked();
      } else {
        expect(targetSwitch).not.toBeChecked();
      }
    },
    { container }
  );
}
