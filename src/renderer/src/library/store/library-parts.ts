import type { UpdateChecks } from "../../updates/update-checks";
import type { RunChange } from "./change-runner";
import type { LibraryState } from "./library-state";
import type { OverviewReader } from "./overview-reader";
import type { OwnVersions } from "./own-versions";
import type { ScreenQuestions } from "./screen-questions";
import type { TurnOnUndo } from "./turn-on-undo";

// What the changes to the Library work with. Each takes only what it needs.
export interface LibraryParts {
  library: LibraryState;
  questions: ScreenQuestions;
  ownVersions: OwnVersions;
  undo: TurnOnUndo;
  reader: OverviewReader;
  checks: UpdateChecks;
  runChange: RunChange;
  // Tells a screen reader about a change that needs no notification, because it
  // shows on screen by itself.
  announceChange(message: string): void;
  // Shows a notification.
  completed(message: string): void;
}
