import assert from "node:assert/strict";
import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  findSkills,
  libraryRow,
  openLibrary,
} from "../../../../e2e/loadout-ui.ts";
import {
  collectionFiles,
  namedSkillFiles,
} from "../../../../src/core/testing/skill-fixtures.ts";

const claude = "claude-code";
const defaults = {
  fresh: 0,
  library: 30,
  matching: 10,
  mixed: 3,
  updates: 40,
  review: 39,
};

export function scenario([kind, ...args]) {
  assert(
    Object.hasOwn(defaults, kind),
    "Choose " + Object.keys(defaults).join(", ")
  );
  const options = {};

  if (kind !== "fresh") {
    options.count = { type: "string" };
  }

  if (kind === "library") {
    options.codex = { type: "string" };
  }

  if (kind === "updates") {
    options.pending = { type: "string" };
  }

  const { values } = parseArgs({ args, options });

  function number(key, fallback, min, max) {
    const value = Number(values[key] ?? fallback);
    assert(
      Number.isInteger(value) && value >= min && value <= max,
      `--${key} must be an integer from ${min} to ${max}`
    );

    return value;
  }

  const min = kind === "mixed" ? 3 : kind === "review" ? 2 : 1;
  const count =
    kind === "fresh" ? 0 : number("count", defaults[kind], min, 500);
  const codex = kind === "matching" ? count : number("codex", 0, 0, count);
  const pending = kind === "updates" ? number("pending", count, 1, count) : 0;
  const long = kind === "updates";
  const prefix = long
    ? "review-detailed-proposals-for-improving-codebase-design"
    : "example";
  const repository = long
    ? "acme/engineering-standards-and-architecture-review-workflows"
    : "acme/examples";
  const names = Array.from(
    { length: count },
    (_, index) => prefix + "-" + String(index + 1).padStart(3, "0")
  );
  const tools = count ? [claude] : [];

  if (codex) {
    tools.push("codex");
  }

  const unmanaged = [];

  if (kind === "matching" || kind === "review") {
    for (const name of names) {
      unmanaged.push({ id: claude, name });
    }
  }

  for (const name of names.slice(0, codex)) {
    unmanaged.push({ id: "codex", name });
  }

  return { kind, repository, names, tools, unmanaged, pending };
}

// Replay both commits in order. The fixture derives commit IDs from the
// content and publication order, including revisions already on disk.
export function publish(
  github,
  { repository, names, pending },
  revised = false
) {
  const files = collectionFiles(names.length ? names : ["pdf-tools", "slides"]);

  if (revised) {
    for (const name of names.slice(0, pending)) {
      files[name + "/SKILL.md"] += "\nRevision two.\n";
    }
  }

  return github.publish(repository, { files }).commitSha;
}

export async function seed(page, github, plan, folders) {
  const { kind, names, unmanaged, pending } = plan;

  if (kind === "fresh") {
    return;
  }

  for (const { id, name } of unmanaged) {
    const folder = join(folders[id], name);
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, "SKILL.md"),
      namedSkillFiles(name)["SKILL.md"] + "\nLocal notes.\n"
    );
  }

  await page.evaluate(
    async ({ kind: mode, repository, tools, names: selected }) => {
      const api = window.loadout;
      const place = mode === "mixed" || mode === "updates";

      if (place) {
        await api.setTargetEnabled("claude-code", true);
      }

      if (mode === "updates") {
        await api.setUpdateSettings({
          frequency: "manual",
          autoApplyUpdates: false,
        });
      }

      if (mode !== "review") {
        const preview = await api.previewSource(repository);

        if (preview.skills?.length !== selected.length) {
          throw new Error("Unexpected source preview");
        }

        await api.installSkills(
          preview.skills.map(({ source }) => ({
            source,
            targetIds: place ? tools : [],
          }))
        );
      }

      // Enabling after installation leaves Library Skills inactive in the tool.
      if (!place) {
        for (const id of tools) {
          await api.setTargetEnabled(id, true);
        }
      }
    },
    plan
  );

  if (kind === "mixed") {
    await appendFile(
      join(folders[claude], names[1], "SKILL.md"),
      "\nLocal edits.\n"
    );
    await rm(join(folders[claude], names[2]), {
      recursive: true,
      maxRetries: 10,
    });
  }

  if (pending) {
    publish(github, plan, true);
    const result = await page.evaluate(() => window.loadout.checkForUpdates());
    assert.equal(result.available, pending, JSON.stringify(result));
  }
}

export async function showReview(page, { repository, names }) {
  await findSkills(page, repository);
  await page
    .getByRole("checkbox", { name: "Select all new Skills" })
    .press("Space");
  await page.getByRole("checkbox", { name: "Claude Code" }).check();
  const choices = page.getByRole("radiogroup", {
    name: /^Claude Code’s own /,
  });
  await choices.first().waitFor();
  assert.equal(await choices.count(), names.length);
  assert.equal(await choices.getByRole("radio", { checked: true }).count(), 0);
}

export async function verify(page, plan, revision) {
  const { kind, names, tools, unmanaged, pending, repository } = plan;
  await openLibrary(page);
  const { targets, skills, unmanagedSkills } = await page.evaluate(() =>
    window.loadout.getLibraryOverview()
  );
  assert.deepEqual(
    targets
      .filter((t) => t.enabled)
      .map((t) => t.id)
      .toSorted(),
    tools
  );
  assert.deepEqual(
    unmanagedSkills.map((s) => s.target.id + "/" + s.name).toSorted(),
    unmanaged.map((s) => s.id + "/" + s.name).toSorted()
  );
  const expected = kind === "review" ? [] : names;
  assert.deepEqual(skills.map((s) => s.name).toSorted(), expected);

  for (const skill of skills) {
    assert.equal(skill.source.repository, repository);
    const index = names.indexOf(skill.name);
    const copy =
      kind === "mixed"
        ? (["synced", "modified", "missing"][index] ?? "synced")
        : kind === "updates"
          ? "synced"
          : undefined;
    assert.deepEqual(
      skill.activeTargets.map((t) => [t.id, t.copy]),
      copy ? [[claude, copy]] : [],
      skill.name
    );
    assert.equal(
      skill.update?.kind,
      index < pending ? "available" : undefined,
      skill.name
    );

    if (index < pending) {
      assert.equal(skill.update.commitSha, revision);
    }
  }

  if (skills.length) {
    await libraryRow(page, names[0]).waitFor();
  }

  if (kind === "review") {
    await showReview(page, plan);
  }

  console.log("Verified in hidden Electron", {
    kind,
    tools,
    library: skills.length,
    unmanaged: unmanagedSkills.length,
    pending,
    copies: skills
      .flatMap((s) => s.activeTargets.map((t) => t.copy))
      .reduce((counts, state) => {
        counts[state] = (counts[state] ?? 0) + 1;

        return counts;
      }, {}),
    ...(kind === "review" && { replacementChoices: names.length }),
  });
}
