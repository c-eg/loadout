import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runHidden } from "./hidden-process.ts";

const usage = `node scripts/upload-pr-screenshots.ts <screenshot.png> [...]
Uploads the selected PNGs publicly to c-eg/loadout and prints their GitHub
attachment URLs. Review each image first. The PR description is unchanged.`;

async function github(args: string[]) {
  const { stdout } = await runHidden(
    "gh",
    ["api", "--hostname", "github.com", ...args],
    60_000
  );

  return stdout.trim();
}

// Use the same upload endpoint as gh --attach for PR editors that accept
// Markdown only. Leave authentication and file streaming to GitHub CLI.
export async function uploadScreenshots(
  files: string[],
  api: (args: string[]) => Promise<string>,
  report: (name: string, url: string) => void
) {
  const signature = Buffer.from("89504e470d0a1a0a", "hex");

  for (const file of files) {
    if (
      !/\.png$/i.test(file) ||
      !(await readFile(file)).subarray(0, signature.length).equals(signature)
    ) {
      throw new Error(`Expected a PNG screenshot: ${file}`);
    }
  }

  const repositoryId = await api(["repos/c-eg/loadout", "--jq", ".id"]);

  for (const file of files) {
    const name = basename(file);
    const params = new URLSearchParams({
      content_type: "image/png",
      name,
      repository_id: repositoryId,
    });
    const url = await api([
      `https://uploads.github.com/user-attachments/assets?${params}`,
      "--method",
      "POST",
      "--header",
      "Content-Type: application/octet-stream",
      "--header",
      "Accept: application/vnd.github+json",
      "--input",
      resolve(file),
      "--jq",
      ".url",
    ]);

    if (
      !/^https:\/\/github\.com\/user-attachments\/assets\/[\da-f-]+$/i.test(url)
    ) {
      throw new Error(`GitHub did not return an attachment URL for ${name}.`);
    }

    report(name, url);
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const files = process.argv.slice(2);

  if (files.length === 0 || files.includes("--help")) {
    console.log(usage);

    if (files.length === 0) {
      process.exitCode = 1;
    }
  } else {
    try {
      await uploadScreenshots(files, github, (name, url) =>
        console.log(name, url)
      );
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    }
  }
}
