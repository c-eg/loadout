import { readFileSync } from "node:fs";
import { babelParse, parse, type SFCDescriptor } from "vue/compiler-sfc";

interface Comment {
  start?: number;
  end?: number;
}

// Neither count includes blank lines and comments.
export interface CodeLines {
  file: number;
  script: number;
}

export function countLines(code: string, comments: Comment[] = []) {
  let kept = "";
  let position = 0;

  for (const { start = 0, end = 0 } of comments) {
    kept += code.slice(position, start);
    // Keep the code around a comment on lines of its own.
    kept += code.slice(start, end).replace(/[^\n]/g, "");
    position = end;
  }

  kept += code.slice(position);

  return kept.split("\n").filter((line) => line.trim()).length;
}

function countScriptLines({ content }: { content: string }) {
  const { comments } = babelParse(content, {
    sourceType: "module",
    plugins: ["typescript"],
    errorRecovery: true,
  });

  return countLines(content, comments ?? []);
}

function countStyleLines({ content }: { content: string }) {
  return countLines(content.replace(/\/\*.*?\*\//gs, ""));
}

function sum(counts: number[]) {
  return counts.reduce((total, count) => total + count, 0);
}

function readComponent(path: string): SFCDescriptor | undefined {
  try {
    return parse(readFileSync(path, "utf8"), { ignoreEmpty: false }).descriptor;
  } catch {
    // An editor can lint a component before it is saved.
    return undefined;
  }
}

// Oxlint lints each script of a component by itself. The first one answers for
// the whole component, so the second has nothing left to count. Undefined if
// the script isn't in the file, such as while an editor holds unsaved changes.
export function componentLines(
  path: string,
  script: string
): CodeLines | undefined {
  const component = readComponent(path);
  const scripts = [component?.script, component?.scriptSetup].filter(
    (block) => !!block
  );
  const position = scripts.findIndex(
    ({ content }) => content.trim() === script.trim()
  );

  if (!component || position === -1) {
    return undefined;
  }

  if (position > 0) {
    return { file: 0, script: 0 };
  }

  const { source, styles } = component;
  const markup = [...scripts, ...styles]
    .reduce((rest, { content }) => rest.replace(content, "\n"), source)
    .replace(/<!--.*?-->/gs, "");
  const scriptLines = sum(scripts.map(countScriptLines));

  return {
    file: scriptLines + sum(styles.map(countStyleLines)) + countLines(markup),
    script: scriptLines,
  };
}
