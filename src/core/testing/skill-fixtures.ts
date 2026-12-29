export function skillMarkdown(
  frontmatter: string,
  body = "# Instructions\n\nFollow these steps."
): string {
  return `---\n${frontmatter}\n---\n\n${body}\n`;
}

export function namedSkillFiles(name: string) {
  return {
    "SKILL.md": skillMarkdown(`name: ${name}\ndescription: Test Skill.`),
  };
}

export function collectionFiles(names: string[]) {
  return Object.fromEntries(
    names.map((name) => [name + "/SKILL.md", namedSkillFiles(name)["SKILL.md"]])
  );
}

export const pdfToolsSkill = skillMarkdown(
  "name: pdf-tools\ndescription: Fill in and merge PDF forms."
);

export const pdfToolsFiles = {
  "SKILL.md": pdfToolsSkill,
  "reference/forms.md": "# Filling in forms",
};

// Published as a newer commit so pdf-tools has an update available.
export const revisedPdfToolsFiles = {
  "SKILL.md": skillMarkdown(
    "name: pdf-tools\ndescription: Updated instructions."
  ),
};

// Written into a Target's copy of pdf-tools to make it Modified.
export const pdfToolsLocalChange = {
  "reference/forms.md": "# My own form notes",
};

export const slidesFiles = {
  "SKILL.md": skillMarkdown("name: slides\ndescription: Build slide decks."),
};

export const releaseNotesSkill = skillMarkdown(
  "name: release-notes\ndescription: Drafts release notes from merged pull requests."
);

// Two Skills among other files in one repository.
export const acmeSkillsFiles = {
  "README.md": "# Acme Skills",
  "docs/guide.md": "# Guide",
  "skills/pdf-tools/SKILL.md": pdfToolsSkill,
  "skills/pdf-tools/reference/forms.md": "# Filling in forms",
  "skills/release-notes/SKILL.md": releaseNotesSkill,
  "skills/release-notes/scripts/collect.py": "print('collecting')",
};
