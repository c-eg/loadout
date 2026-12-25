const nestedAtRules =
  /^@(?:media|supports|layer|container|scope|starting-style)\b/i;

// Every class a stylesheet has a rule for.
export function extractCssClassSelectors(css: string): Set<string> {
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
