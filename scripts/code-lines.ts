import { readFileSync } from "node:fs";
import { parse, type SFCDescriptor } from "vue/compiler-sfc";

// Neither count includes blank lines and comments.
export interface CodeLines {
  file: number;
  script: number;
}

function countLines(code: string) {
  return code.split("\n").filter((line) => line.trim()).length;
}

// Keeps the code around a comment on lines of its own.
function blankOut(comment: string) {
  return comment.replace(/[^\n]/g, "");
}

export function countScriptLines(
  script: string,
  comments: Array<{ range: [number, number] }>
) {
  let code = "";
  let position = 0;

  for (const { range } of comments) {
    const [start, end] = range;
    code += script.slice(position, start) + blankOut(script.slice(start, end));
    position = end;
  }

  return countLines(code + script.slice(position));
}

// For the code that Oxlint hasn't parsed. After code on the same line, `//` and
// `/*` could be part of a string, and leaving them in rarely adds a line.
function countOtherLines(code: string) {
  const comments = /<!--.*?-->|^\s*\/\*.*?\*\/|^\s*\/\/[^\n]*/gms;

  return countLines(code.replace(comments, blankOut));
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
  script: string,
  scriptLines: number
): CodeLines | undefined {
  const component = readComponent(path);
  const [first, second] = [component?.script, component?.scriptSetup].filter(
    (block) => !!block
  );

  if (second?.content.trim() === script.trim()) {
    return { file: 0, script: 0 };
  }

  if (!component || first?.content.trim() !== script.trim()) {
    return undefined;
  }

  const others = component.source.replace(first.content, "\n");

  return {
    file: scriptLines + countOtherLines(others),
    script: scriptLines + countOtherLines(second?.content ?? ""),
  };
}
