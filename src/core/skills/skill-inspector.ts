import { posix } from "node:path";
import { parse, YAMLParseError } from "yaml";
import {
  findUnsafeSkillFilePath,
  unsafeSkillFilePathMessage,
} from "./skill-file-paths";

export interface InspectedSkill {
  name: string;
  description: string;
  files: string[];
  scriptFiles: string[];
}

export type SkillInspection =
  { valid: true; skill: InspectedSkill } | { valid: false; problem: string };

type FrontmatterParse =
  | { parsed: true; fields: Record<string, unknown> }
  | { parsed: false; problem: string };

const frontmatterDelimiter = "---";
const linesBeforeFrontmatter = 1;
const maxSkillNameLength = 64;
const maxDescriptionLength = 1024;
const skillNamePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const windowsReservedNamePattern = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
const scriptsFolderName = "scripts";
const scriptExtensions = new Set([
  ".sh",
  ".ps1",
  ".bat",
  ".cmd",
  ".py",
  ".js",
  ".ts",
  ".rb",
]);

function isScriptFile(path: string): boolean {
  const folders = path.split("/").slice(0, -1);

  return (
    folders.includes(scriptsFolderName) ||
    scriptExtensions.has(posix.extname(path).toLowerCase())
  );
}

function invalid(problem: string): SkillInspection {
  return { valid: false, problem };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isValidSkillName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.length <= maxSkillNameLength &&
    skillNamePattern.test(name)
  );
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === "";
}

function isFrontmatterDelimiter(line: string): boolean {
  return line.trimEnd() === frontmatterDelimiter;
}

function frontmatterBlockOf(markdown: string): string | undefined {
  const lines = markdown.split(/\r?\n/);

  if (!isFrontmatterDelimiter(lines[0] ?? "")) {
    return undefined;
  }

  const closingIndex = lines.findIndex(
    (line, index) => index > 0 && isFrontmatterDelimiter(line)
  );

  return closingIndex === -1
    ? undefined
    : lines.slice(1, closingIndex).join("\n");
}

function parseFrontmatter(block: string): FrontmatterParse {
  try {
    const fields: unknown = parse(block, { logLevel: "error" });

    return { parsed: true, fields: isRecord(fields) ? fields : {} };
  } catch (error) {
    if (!(error instanceof YAMLParseError)) {
      throw error;
    }

    const frontmatterLine = error.linePos?.[0].line;
    const location = frontmatterLine
      ? ` (see line ${frontmatterLine + linesBeforeFrontmatter})`
      : "";

    return {
      parsed: false,
      problem: `SKILL.md frontmatter isn't valid YAML${location}.`,
    };
  }
}

// A Skill Loadout didn't install can have anything in its SKILL.md.
export function findDescription(markdown: string): string | undefined {
  const block = frontmatterBlockOf(markdown);
  const frontmatter = block === undefined ? undefined : parseFrontmatter(block);

  if (!frontmatter?.parsed) {
    return undefined;
  }

  const { description } = frontmatter.fields;

  return typeof description === "string"
    ? description.trim().slice(0, maxDescriptionLength) || undefined
    : undefined;
}

export function inspectSkill(
  filePaths: string[],
  entryPoint: Uint8Array | undefined
): SkillInspection {
  const unsafePath = findUnsafeSkillFilePath(filePaths);

  if (unsafePath !== undefined) {
    return invalid(unsafeSkillFilePathMessage(unsafePath));
  }

  if (!entryPoint) {
    return invalid("There's no SKILL.md file at the top level of this Skill.");
  }

  const block = frontmatterBlockOf(new TextDecoder().decode(entryPoint));

  if (block === undefined) {
    return invalid(
      "SKILL.md must start with YAML frontmatter between two --- lines."
    );
  }

  const frontmatter = parseFrontmatter(block);

  if (!frontmatter.parsed) {
    return invalid(frontmatter.problem);
  }

  const { name, description } = frontmatter.fields;

  if (isBlank(name)) {
    return invalid("SKILL.md frontmatter needs a name.");
  }

  if (!isValidSkillName(name)) {
    return invalid(
      `The Skill name ${JSON.stringify(name)} in SKILL.md can only use lowercase letters, numbers, and single hyphens between them (up to ${maxSkillNameLength} characters).`
    );
  }

  // Remote subfolder names are intentionally not required to match SKILL.md's
  // name; Loadout places every Skill under <name>/ locally (see ADR-0007).
  if (windowsReservedNamePattern.test(name)) {
    return invalid(
      `The Skill name ${JSON.stringify(name)} in SKILL.md is reserved by Windows and can't be used as a folder name.`
    );
  }

  if (typeof description !== "string" || description.trim() === "") {
    return invalid("SKILL.md frontmatter needs a description.");
  }

  const trimmedDescription = description.trim();

  if (trimmedDescription.length > maxDescriptionLength) {
    return invalid(
      `SKILL.md frontmatter description must be ${maxDescriptionLength.toLocaleString("en-US")} characters or fewer.`
    );
  }

  const paths = filePaths.toSorted();

  return {
    valid: true,
    skill: {
      name,
      description: trimmedDescription,
      files: paths,
      scriptFiles: paths.filter(isScriptFile),
    },
  };
}
