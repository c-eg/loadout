import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractCssClassSelectors } from "./testing/css-classes";
import { extractVueTemplateClasses } from "./testing/vue-classes";

const rendererSrcDir = dirname(fileURLToPath(import.meta.url));
const stylesCssPath = join(rendererSrcDir, "styles.css");

async function readStyles(): Promise<string> {
  const index = await readFile(stylesCssPath, "utf8");
  const imported = [...index.matchAll(/^@import "(.+)";$/gm)];
  const parts = await Promise.all(
    imported.map(([, path]) => readFile(join(rendererSrcDir, path!), "utf8"))
  );

  return parts.join("\n");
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

    for (const [tag] of source.matchAll(/<button\b(?:[^>"]|"[^"]*")*>/g)) {
      if (!known.test(tag)) {
        plain.push(`${file}: ${tag}`);
      }
    }
  }

  expect(plain).toEqual([]);
});

describe("renderer stylesheet coverage", () => {
  it("defines a CSS selector in the stylesheets for every class referenced in renderer .vue files", async () => {
    const [css, vueFiles] = await Promise.all([
      readStyles(),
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
            (busy ? 'Loading' : message) && 'has-message',
            size || 'default-size',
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
      "has-message",
      "default-size",
      "has-badge",
      "active",
      "good-state",
      "bad-state",
    ]);
  });
});
