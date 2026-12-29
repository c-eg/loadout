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

// Every class a template can give an element, including in simple bindings.
export function extractVueTemplateClasses(vueSource: string): string[] {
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
