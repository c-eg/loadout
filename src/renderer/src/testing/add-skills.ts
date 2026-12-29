import userEvent from "@testing-library/user-event";
import { screen } from "@testing-library/vue";
import type { CoreEngine } from "../../../core/api";
import type { CoreSandbox } from "../../../core/testing/core-sandbox";
import {
  pdfToolsFiles,
  releaseNotesSkill,
} from "../../../core/testing/skill-fixtures";
import { findSkills } from "./loadout-queries";
import { renderLoadout } from "./render-loadout";

export const acmeSkillsFiles = {
  "README.md": "# Acme Skills",
  "skills/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
  "skills/pdf-tools/reference/forms.md": "# Filling in forms",
  "skills/release-notes/SKILL.md": releaseNotesSkill,
  "skills/release-notes/scripts/collect.py": "print('collecting')",
};

export function checkbox(name: string) {
  return screen.getByRole("checkbox", { name });
}

export function repositoryField() {
  return screen.getByRole("textbox", { name: "GitHub repository" });
}

export function addSkillsSteps(sandbox: CoreSandbox) {
  async function find(repository: string, engine?: CoreEngine) {
    const user = userEvent.setup();
    renderLoadout(engine ?? sandbox.launchEngine());
    await findSkills(user, repository);

    return user;
  }

  return { find };
}
