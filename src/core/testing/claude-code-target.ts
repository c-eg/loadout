import type { CoreEngine } from "../api";
import { skillMarkdown } from "./skill-fixtures";

export const claudeCode = { id: "claude-code", name: "Claude Code" };
export const cursor = { id: "cursor", name: "Cursor" };

export const chartsFiles = {
  "SKILL.md": skillMarkdown("name: charts\ndescription: Draw charts."),
};

export async function findClaudeCode(engine: CoreEngine) {
  return (await engine.listTargets()).find(({ id }) => id === "claude-code");
}
