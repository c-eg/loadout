export function skillMarkdown(
  frontmatter: string,
  body = "# Instructions\n\nFollow these steps."
): string {
  return `---\n${frontmatter}\n---\n\n${body}\n`;
}

export const pdfToolsSkill = skillMarkdown(
  "name: pdf-tools\ndescription: Fill in and merge PDF forms."
);

export const pdfToolsFiles = {
  "SKILL.md": pdfToolsSkill,
  "reference/forms.md": "# Filling in forms",
};

export const slidesFiles = {
  "SKILL.md": skillMarkdown("name: slides\ndescription: Build slide decks."),
};
