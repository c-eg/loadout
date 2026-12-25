import type { LibraryOverview } from "../../../../shared/loadout-bridge";
import type { UpdateChecks } from "../../updates/update-checks";
import type { RunChange } from "./change-runner";
import type { ToolFollowUps } from "./follow-ups";
import type { LibraryState } from "./library-state";
import type { ScreenQuestions } from "./screen-questions";

// What the changes to the Library work with. Each takes only what it needs.
export interface LibraryParts {
  library: LibraryState;
  questions: ScreenQuestions;
  followUps: ToolFollowUps;
  // Reads the Library while a change is under way, for a question about it.
  reread(): Promise<LibraryOverview>;
  checks: UpdateChecks;
  runChange: RunChange;
  // Tells a screen reader about a change that needs no notification, because it
  // shows on screen by itself.
  announceChange(message: string): void;
  // Shows a notification.
  completed(message: string): void;
}
