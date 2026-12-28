import type { UserEvent } from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";

export function filterButton() {
  return screen.getByRole("button", { name: /^Show: / });
}

// What a list of Skills shows now, and how many that is.
export function findShown(name: string) {
  return screen.findByRole("button", { name: `Show: ${name}` });
}

// The filter's menu says how many there are of each, even while it is closed.
export function findFilter(name: string) {
  return screen.findByRole("button", { name, hidden: true });
}

export async function chooseFilter(user: UserEvent, name: string) {
  await findFilter(name);
  await user.click(filterButton());
  const menu = screen.getByRole("list", { name: "Show" });
  await user.click(within(menu).getByRole("button", { name }));
}
