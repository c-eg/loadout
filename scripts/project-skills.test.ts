import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, it } from "vitest";

// Codex reads .agents/skills and Claude Code reads only .claude/skills, so each
// project skill has a stub there that sends Claude Code to the real file.
const skills = skillNames(".agents/skills");

function skillNames(folder: string) {
  return globSync("*/SKILL.md", { cwd: folder }).map((file) => dirname(file));
}

function expectedStub(name: string) {
  const path = `.agents/skills/${name}/SKILL.md`;
  const [frontmatter] =
    /^---\n.+?\n---\n/s.exec(readFileSync(path, "utf8")) ?? [];

  if (!frontmatter) {
    throw new Error(
      `Start ${path} with frontmatter between two --- lines, using LF line endings.`
    );
  }

  return `${frontmatter}
Read \`${path}\` from the repo root now and follow it. Resolve its relative links from that folder, not this one.
`;
}

it.each(skills)("gives Claude Code a matching stub for %s", (name) => {
  const path = `.claude/skills/${name}/SKILL.md`;
  const stub = existsSync(path) ? readFileSync(path, "utf8") : "";
  const expected = expectedStub(name);

  expect(stub, `Write exactly this to ${path}:\n\n${expected}`).toBe(expected);
});

it("keeps every real project skill in .agents/skills", () => {
  const unmatched = skillNames(".claude/skills").filter(
    (name) => !skills.includes(name)
  );

  expect(
    unmatched,
    "These .claude/skills folders have no match in .agents/skills. Move a real skill there and leave a stub, or delete a leftover stub."
  ).toEqual([]);
});
