const nestedAtRules =
  /^@(?:media|supports|layer|container|scope|starting-style)\b/i;
const commentsAndStrings =
  /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|'(?:\\[\s\S]|[^'\\])*(?:'|$)/g;

function classesInSelector(selector: string): string[] {
  const withoutAttributes = selector.replace(/\[[^\]]*\]/g, "");

  return [...withoutAttributes.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)].map(
    ([, className]) => className!
  );
}

export function extractCssClassSelectors(css: string): Set<string> {
  const classes = new Set<string>();
  const blocks: Array<"at-rule" | "declarations"> = [];
  let buffer = "";

  for (const ch of css.replace(commentsAndStrings, "")) {
    const insideDeclarations = blocks.at(-1) === "declarations";

    if (ch === "{") {
      const header = buffer.trim();
      buffer = "";

      if (!insideDeclarations && nestedAtRules.test(header)) {
        blocks.push("at-rule");
        continue;
      }

      blocks.push("declarations");

      if (!insideDeclarations && !header.startsWith("@")) {
        for (const className of classesInSelector(header)) {
          classes.add(className);
        }
      }
    } else if (ch === "}") {
      blocks.pop();
      buffer = "";
    } else if (ch === ";") {
      buffer = "";
    } else if (!insideDeclarations) {
      buffer += ch;
    }
  }

  return classes;
}
