import type { UserEvent } from "@testing-library/user-event";
import { screen } from "@testing-library/vue";

// The page a first launch opens on.
export function findSetup() {
  return screen.findByRole("heading", {
    level: 1,
    name: "Which AI tools should Loadout manage?",
  });
}

export async function skipSetup(user: UserEvent) {
  // There's nothing to skip on the first step without an AI tool to tick.
  await user.click(screen.getByRole("button", { name: /^(Next|Skip)$/ }));
  await user.click(screen.getByRole("button", { name: "Skip" }));
}
