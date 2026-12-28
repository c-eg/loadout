import userEvent, { type UserEvent } from "@testing-library/user-event";
import {
  screen,
  within,
  type BoundFunctions,
  type queries,
} from "@testing-library/vue";
import type { CoreEngine } from "../../../core/api";
import type { CoreSandbox } from "../../../core/testing/core-sandbox";
import { tab } from "./loadout-queries";
import { renderLoadout, type RenderedLoadout } from "./render-loadout";

export const manageClaude = "Manage Skills for Claude Code";

export interface AiToolsPage extends RenderedLoadout {
  user: UserEvent;
  tools: BoundFunctions<typeof queries>;
}

export function aiToolsSteps(sandbox: CoreSandbox) {
  async function openAiTools(
    bridge: CoreEngine = sandbox.launchEngine()
  ): Promise<AiToolsPage> {
    const user = userEvent.setup();
    const rendered = renderLoadout(bridge);
    // The menu bar arrives with the Library, after first-launch setup if any.
    const start = await screen.findByRole("heading", {
      level: 1,
      name: /^(All Skills|Which AI tools should Loadout manage\?)$/,
    });
    if (start.textContent.includes("Which AI tools")) {
      await user.click(screen.getByRole("button", { name: /^(Next|Skip)$/ }));
      await user.click(screen.getByRole("button", { name: "Skip" }));
    }
    await user.click(tab("Settings"));
    const tools = within(screen.getByRole("region", { name: "AI tools" }));
    return { user, tools, ...rendered };
  }

  return { openAiTools };
}
