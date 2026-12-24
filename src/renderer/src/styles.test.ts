import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const rendererSrcDir = dirname(fileURLToPath(import.meta.url));
const stylesCssPath = join(rendererSrcDir, "styles.css");

const nestedAtRules =
  /^@(?:media|supports|layer|container|scope|starting-style)\b/i;

function extractCssClassSelectors(css: string): Set<string> {
  const classes = new Set<string>();
  const blocks: Array<"at-rule" | "declarations"> = [];
  let buffer = "";
  let inComment = false;
  let quote: '"' | "'" | null = null;

  for (let index = 0; index < css.length; index += 1) {
    const ch = css[index] ?? "";
    const next = css[index + 1] ?? "";

    if (inComment) {
      if (ch === "*" && next === "/") {
        inComment = false;
        index += 1;
      }
      continue;
    }

    if (quote !== null) {
      if (ch === "\\") {
        index += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      inComment = true;
      index += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (ch === "{") {
      const header = buffer.trim();
      buffer = "";
      const insideDeclarations = blocks.at(-1) === "declarations";
      if (insideDeclarations) {
        blocks.push("declarations");
      } else if (header.startsWith("@")) {
        blocks.push(nestedAtRules.test(header) ? "at-rule" : "declarations");
      } else {
        const withoutAttributes = header.replace(/\[[^\]]*\]/g, "");
        for (const match of withoutAttributes.matchAll(
          /\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g
        )) {
          const className = match[1];
          if (className) {
            classes.add(className);
          }
        }
        blocks.push("declarations");
      }
      continue;
    }

    if (ch === "}") {
      blocks.pop();
      buffer = "";
      continue;
    }

    if (ch === ";") {
      buffer = "";
      continue;
    }

    if (blocks.at(-1) !== "declarations") {
      buffer += ch;
    }
  }

  return classes;
}

function splitTopLevel(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let quote: '"' | "'" | "`" | null = null;

  for (let index = 0; index < input.length; index += 1) {
    const ch = input[index] ?? "";
    if (quote !== null) {
      current += ch;
      if (ch === "\\") {
        index += 1;
        current += input[index] ?? "";
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
      current += ch;
      continue;
    }

    if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
      current += ch;
      continue;
    }

    if (depth === 0 && input.startsWith(delimiter, index)) {
      parts.push(current);
      current = "";
      index += delimiter.length - 1;
      continue;
    }

    current += ch;
  }

  parts.push(current);
  return parts;
}

function unwrapQuotes(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed.length < 2) {
    return undefined;
  }
  const first = trimmed[0];
  const last = trimmed.at(-1);
  if ((first !== "'" && first !== '"') || first !== last) {
    return undefined;
  }
  const inner = trimmed.slice(1, -1);
  // Ensure there is no unescaped closing quote earlier in the expression.
  for (let index = 0; index < inner.length; index += 1) {
    if (inner[index] === "\\") {
      index += 1;
      continue;
    }
    if (inner[index] === first) {
      return undefined;
    }
  }
  return inner;
}

function splitClassTokens(value: string): string[] {
  return value
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

function findTopLevelTernary(
  expression: string
): { whenTrue: string; whenFalse: string } | undefined {
  let depth = 0;
  let quote: '"' | "'" | "`" | null = null;
  let questionIndex = -1;
  let nestedTernaries = 0;

  for (let index = 0; index < expression.length; index += 1) {
    const ch = expression[index] ?? "";
    if (quote !== null) {
      if (ch === "\\") {
        index += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }

    if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
      continue;
    }

    if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
      continue;
    }

    if (depth !== 0) {
      continue;
    }

    if (
      ch === "?" &&
      expression[index + 1] !== "?" &&
      expression[index + 1] !== "."
    ) {
      if (questionIndex === -1) {
        questionIndex = index;
      } else {
        nestedTernaries += 1;
      }
    } else if (ch === ":" && questionIndex !== -1) {
      if (nestedTernaries === 0) {
        return {
          whenTrue: expression.slice(questionIndex + 1, index),
          whenFalse: expression.slice(index + 1),
        };
      }
      nestedTernaries -= 1;
    }
  }

  return undefined;
}

function extractClassesFromBinding(expression: string): string[] {
  const trimmed = expression.trim();
  if (trimmed === "") {
    return [];
  }

  if (trimmed.startsWith("(") && trimmed.endsWith(")")) {
    const inner = trimmed.slice(1, -1);
    if (splitTopLevel(inner, ",").length === 1) {
      return extractClassesFromBinding(inner);
    }
  }

  const literal = unwrapQuotes(trimmed);
  if (literal !== undefined) {
    return splitClassTokens(literal);
  }

  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return splitTopLevel(trimmed.slice(1, -1), ",").flatMap((item) =>
      extractClassesFromBinding(item)
    );
  }

  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    const classes: string[] = [];
    for (const entry of splitTopLevel(trimmed.slice(1, -1), ",")) {
      const part = entry.trim();
      if (part === "" || part.startsWith("...") || part.startsWith("[")) {
        continue;
      }
      const colonParts = splitTopLevel(part, ":");
      const rawKey = colonParts[0]?.trim() ?? "";
      const quotedKey = unwrapQuotes(rawKey);
      if (quotedKey !== undefined) {
        classes.push(...splitClassTokens(quotedKey));
      } else if (/^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(rawKey)) {
        classes.push(rawKey);
      }
    }
    return classes;
  }

  const ternary = findTopLevelTernary(trimmed);
  if (ternary) {
    return [
      ...extractClassesFromBinding(ternary.whenTrue),
      ...extractClassesFromBinding(ternary.whenFalse),
    ];
  }

  const andParts = splitTopLevel(trimmed, "&&");
  if (andParts.length > 1) {
    return extractClassesFromBinding(andParts.at(-1) ?? "");
  }

  return [];
}

function extractVueTemplateClasses(vueSource: string): string[] {
  const openMatch = /<template\b[^>]*>/i.exec(vueSource);
  const closeIndex = vueSource.lastIndexOf("</template>");
  if (!openMatch || closeIndex === -1) {
    return [];
  }

  const template = vueSource
    .slice(openMatch.index + openMatch[0].length, closeIndex)
    .replace(/<!--[\s\S]*?-->/g, "");

  const classes: string[] = [];
  let index = 0;

  while (index < template.length) {
    if (template.startsWith("{{", index)) {
      const end = template.indexOf("}}", index + 2);
      index = end === -1 ? template.length : end + 2;
      continue;
    }

    if (
      template[index] !== "<" ||
      !/[a-zA-Z]/.test(template[index + 1] ?? "")
    ) {
      index += 1;
      continue;
    }

    // Advance past tag name.
    index += 1;
    while (index < template.length && !/[\s/>]/.test(template[index] ?? "")) {
      index += 1;
    }

    // Read attributes until unquoted `>`.
    while (index < template.length) {
      while (index < template.length && /\s/.test(template[index] ?? "")) {
        index += 1;
      }
      const ch = template[index] ?? "";
      if (ch === ">") {
        index += 1;
        break;
      }
      if (ch === "/" && template[index + 1] === ">") {
        index += 2;
        break;
      }

      const nameStart = index;
      while (
        index < template.length &&
        !/[\s=/>]/.test(template[index] ?? "")
      ) {
        index += 1;
      }
      const attrName = template.slice(nameStart, index);

      while (index < template.length && /\s/.test(template[index] ?? "")) {
        index += 1;
      }

      if (template[index] !== "=") {
        continue;
      }
      index += 1;

      while (index < template.length && /\s/.test(template[index] ?? "")) {
        index += 1;
      }

      let attrValue = "";
      const quote = template[index];
      if (quote === '"' || quote === "'") {
        index += 1;
        const valueStart = index;
        while (index < template.length && template[index] !== quote) {
          index += 1;
        }
        attrValue = template.slice(valueStart, index);
        if (template[index] === quote) {
          index += 1;
        }
      } else {
        const valueStart = index;
        while (
          index < template.length &&
          !/[\s>]/.test(template[index] ?? "")
        ) {
          index += 1;
        }
        attrValue = template.slice(valueStart, index);
      }

      if (attrName === "class") {
        classes.push(...splitClassTokens(attrValue));
      } else if (attrName === ":class" || attrName === "v-bind:class") {
        classes.push(...extractClassesFromBinding(attrValue));
      }
    }
  }

  return classes;
}

async function listVueFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listVueFiles(fullPath)));
    } else if (entry.isFile() && entry.name.endsWith(".vue")) {
      files.push(fullPath);
    }
  }
  return files.toSorted();
}

// Drawn with a border or a fill, so nobody mistakes it for text.
const buttonLooks = [
  "primary-button",
  "secondary-button",
  "danger-button",
  "icon-button",
  "big-choice",
];
// Ways around the app, drawn as tabs, menus, lists and headings.
const waysAround = [
  "app-name",
  "app-nav-link",
  "menu-item",
  "side-item",
  "band-name",
  "skill-name",
];

it("draws every button as a button", async () => {
  const vueFiles = await readdir(rendererSrcDir, { recursive: true });
  const known = new RegExp(
    `(?<![\\w-])(?:${[...buttonLooks, ...waysAround].join("|")})(?![\\w-])`
  );
  const plain: string[] = [];
  for (const file of vueFiles.filter((name) => name.endsWith(".vue"))) {
    const source = await readFile(join(rendererSrcDir, file), "utf8");
    for (const [tag] of source.matchAll(/<button\b(?:[^>"]|"[^"]*")*>/g))
      if (!known.test(tag)) plain.push(`${file}: ${tag}`);
  }
  expect(plain).toEqual([]);
});

describe("renderer stylesheet coverage", () => {
  it("defines a CSS selector in styles.css for every class referenced in renderer .vue files", async () => {
    const [css, vueFiles] = await Promise.all([
      readFile(stylesCssPath, "utf8"),
      listVueFiles(rendererSrcDir),
    ]);
    expect(vueFiles.length).toBeGreaterThan(0);

    const definedClasses = extractCssClassSelectors(css);
    const missing: string[] = [];

    for (const vueFile of vueFiles) {
      const source = await readFile(vueFile, "utf8");
      const relativePath = relative(rendererSrcDir, vueFile)
        .split(sep)
        .join("/");
      const referenced = new Set(extractVueTemplateClasses(source));
      for (const className of [...referenced].toSorted()) {
        if (!definedClasses.has(className)) {
          missing.push(`${relativePath}: .${className}`);
        }
      }
    }

    expect(missing).toEqual([]);
  });

  it("extracts class selectors inside nested @media rules while ignoring property values and strings", () => {
    const defined = extractCssClassSelectors(`
      /* .commented-out { color: red; } */
      .card[data-kind=".in-attr"] {
        font-size: 0.85rem;
        content: ".in-string";
      }
      @media (prefers-color-scheme: dark) {
        .card-dark:hover + .card-sibling {
          color: white;
        }
      }
    `);

    expect([...defined].toSorted()).toEqual([
      "card",
      "card-dark",
      "card-sibling",
    ]);
  });

  it("extracts static and simple bound Vue classes without false positives on dynamic expressions", () => {
    const classes = extractVueTemplateClasses(`
      <template>
        <!-- <div class="commented-class"></div> -->
        <section
          v-if="items.length > 0"
          class="panel  panel-open"
          :class="[
            'from-array',
            status === 'failed' ? 'is-error' : '',
            isReady && 'is-ready',
            { 'has-badge': count > 0, active: isActive },
            dynamicClassName,
          ]"
        >
          <span v-bind:class="ok ? 'good-state' : 'bad-state'">
            class="in-text-content"
          </span>
        </section>
      </template>
    `);

    expect(classes).toEqual([
      "panel",
      "panel-open",
      "from-array",
      "is-error",
      "is-ready",
      "has-badge",
      "active",
      "good-state",
      "bad-state",
    ]);
  });
});
