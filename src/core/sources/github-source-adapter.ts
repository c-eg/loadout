import type { LinkedSource, SkillSource, SkillSourceRef } from "../api";
import {
  assertSafeSkillFilePath,
  isSafeSkillFilePath,
  skillEntryPoint,
  unsafeSkillFilePathMessage,
} from "../skills/skill-folder";
import {
  parseGitHubSourceLink,
  type GitHubLinkedLocation,
} from "./github-source-link";
import {
  describeSourceLocation,
  type DiscoveredSkillFolder,
  type SkillFile,
  type SourceAdapter,
} from "./source-adapter";

export interface GitHubSourceAdapterOptions {
  apiBaseUrl?: string;
  rawBaseUrl?: string;
}

interface RepositoryJson {
  full_name: string;
  default_branch: string;
  html_url: string;
}

interface CommitJson {
  sha: string;
  commit: { tree: { sha: string } };
}

interface BranchJson {
  commit: CommitJson;
}

interface TreeEntryJson {
  path: string;
  mode: string;
  type: string;
  sha: string;
}

interface TreeJson {
  tree: TreeEntryJson[];
  truncated?: boolean;
}

interface ResolvedLocation {
  ref: SkillSourceRef;
  path: string;
  commit: CommitJson;
}

const defaultApiBaseUrl = "https://api.github.com";
const defaultRawBaseUrl = "https://raw.githubusercontent.com";
const executableFileMode = "100755";
const symlinkFileMode = "120000";
const notFoundStatuses = new Set([404, 422]);
const userAgentHeaders = { "User-Agent": "loadout" };
const apiHeaders = {
  ...userAgentHeaders,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
};

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function joinPath(...parts: string[]): string {
  return parts.filter(Boolean).join("/");
}

function symlinkMessage(path: string): string {
  return `This Skill contains a symbolic link (${path}), which loadout doesn't support.`;
}

async function send(
  url: string,
  headers: Record<string, string>
): Promise<Response> {
  try {
    return await fetch(url, { headers });
  } catch {
    throw new Error(
      "GitHub couldn't be reached. Check your internet connection and try again."
    );
  }
}

function isRateLimited(response: Response): boolean {
  return (
    (response.status === 403 || response.status === 429) &&
    response.headers.get("x-ratelimit-remaining") === "0"
  );
}

function unexpectedResponseError(response: Response): Error {
  if (isRateLimited(response)) {
    return new Error(
      "GitHub's rate limit has been reached. Wait a while and try again."
    );
  }
  return new Error(
    `GitHub responded with an unexpected error (HTTP ${response.status}). Try again later.`
  );
}

function folderHoldingEntryPoint(entry: TreeEntryJson): string | undefined {
  if (entry.type !== "blob") {
    return undefined;
  }
  if (entry.path === skillEntryPoint) {
    return "";
  }
  const suffix = `/${skillEntryPoint}`;
  return entry.path.endsWith(suffix)
    ? entry.path.slice(0, -suffix.length)
    : undefined;
}

function isInsideFolder(path: string, folder: string): boolean {
  return folder === "" || path.startsWith(`${folder}/`);
}

// A Skill's own files may include further SKILL.md files, so only the
// outermost folder holding a SKILL.md counts as a Skill.
function outermostSkillFolders(tree: TreeEntryJson[]): string[] {
  const candidates = tree
    .map(folderHoldingEntryPoint)
    .filter((folder) => folder !== undefined)
    .toSorted((a, b) => a.length - b.length);
  const outermost: string[] = [];
  for (const folder of candidates) {
    if (!outermost.some((parent) => isInsideFolder(folder, parent))) {
      outermost.push(folder);
    }
  }
  return outermost.toSorted();
}

function blobsInFolder(tree: TreeEntryJson[], folder: string): TreeEntryJson[] {
  const prefixLength = folder === "" ? 0 : folder.length + 1;
  return tree
    .filter(
      (entry) => entry.type === "blob" && isInsideFolder(entry.path, folder)
    )
    .map((entry) => ({ ...entry, path: entry.path.slice(prefixLength) }));
}

export function createGitHubSourceAdapter({
  apiBaseUrl = defaultApiBaseUrl,
  rawBaseUrl = defaultRawBaseUrl,
}: GitHubSourceAdapterOptions = {}): SourceAdapter {
  async function findJson<T>(path: string): Promise<T | undefined> {
    const response = await send(`${apiBaseUrl}${path}`, apiHeaders);
    if (notFoundStatuses.has(response.status)) {
      return undefined;
    }
    if (!response.ok) {
      throw unexpectedResponseError(response);
    }
    return (await response.json()) as T;
  }

  async function getJson<T>(path: string, notFoundMessage: string): Promise<T> {
    const json = await findJson<T>(path);
    if (json === undefined) {
      throw new Error(notFoundMessage);
    }
    return json;
  }

  function getTree(
    repository: string,
    treeSha: string,
    recursive: boolean
  ): Promise<TreeJson> {
    return getJson<TreeJson>(
      `/repos/${encodePath(repository)}/git/trees/${encodeURIComponent(treeSha)}${recursive ? "?recursive=1" : ""}`,
      `GitHub couldn't find the files of ${repository}. Try again later.`
    );
  }

  async function downloadFile(
    source: SkillSource,
    path: string
  ): Promise<Uint8Array> {
    const response = await send(
      `${rawBaseUrl}/${encodePath(source.repository)}/${encodeURIComponent(source.commitSha)}/${encodePath(joinPath(source.path, path))}`,
      userAgentHeaders
    );
    if (!response.ok) {
      throw unexpectedResponseError(response);
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  async function resolveRef(
    repository: string,
    ref: string
  ): Promise<Omit<ResolvedLocation, "path"> | undefined> {
    const branch = await findJson<BranchJson>(
      `/repos/${encodePath(repository)}/branches/${encodePath(ref)}`
    );
    if (branch) {
      return { ref: { kind: "branch", name: ref }, commit: branch.commit };
    }
    const commit = await findJson<CommitJson>(
      `/repos/${encodePath(repository)}/commits/${encodePath(ref)}`
    );
    return commit && { ref: { kind: "pinned", name: ref }, commit };
  }

  async function resolveLocation(
    repository: RepositoryJson,
    locations: GitHubLinkedLocation[] = [
      { ref: repository.default_branch, path: "" },
    ]
  ): Promise<ResolvedLocation> {
    for (const { ref, path } of locations) {
      const resolved = await resolveRef(repository.full_name, ref);
      if (resolved) {
        return { ...resolved, path };
      }
    }
    throw new Error(
      `${repository.full_name} has no branch, tag, or commit that matches that link.`
    );
  }

  async function findFolderTreeSha(
    repository: string,
    rootTreeSha: string,
    path: string
  ): Promise<string> {
    let treeSha = rootTreeSha;
    for (const name of path.split("/").filter(Boolean)) {
      const { tree } = await getTree(repository, treeSha, false);
      const folder = tree.find(
        (entry) => entry.type === "tree" && entry.path === name
      );
      if (!folder) {
        throw new Error(`There's no folder at ${path} in ${repository}.`);
      }
      treeSha = folder.sha;
    }
    return treeSha;
  }

  async function fetchPinned(source: SkillSource): Promise<SkillFile[]> {
    if (source.path !== "") {
      assertSafeSkillFilePath(source.path);
    }
    const { tree, truncated } = await getTree(
      source.repository,
      source.treeSha,
      true
    );
    if (truncated) {
      throw new Error(
        `There are too many files in ${describeSourceLocation(source)} for loadout to fetch as a single Skill.`
      );
    }
    const blobs = blobsInFolder(tree, "");
    for (const entry of blobs) {
      if (entry.mode === symlinkFileMode) {
        throw new Error(symlinkMessage(entry.path));
      }
      assertSafeSkillFilePath(entry.path);
    }
    return Promise.all(
      blobs.map(async (entry) => ({
        path: entry.path,
        content: await downloadFile(source, entry.path),
        executable: entry.mode === executableFileMode,
      }))
    );
  }

  return {
    async discoverSkills(sourceInput) {
      const link = parseGitHubSourceLink(sourceInput);
      if (!link) {
        throw new Error(
          "Enter a GitHub repository link, such as https://github.com/owner/repo, or its owner/repo shorthand."
        );
      }
      const { owner, repo } = link;
      const repository = await getJson<RepositoryJson>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        `There's no public GitHub repository at ${owner}/${repo}.`
      );
      const { ref, path, commit } = await resolveLocation(
        repository,
        link.locations
      );
      const linked: LinkedSource = {
        repository: repository.full_name,
        url: repository.html_url,
        path,
        ref,
      };
      const scopeTreeSha = await findFolderTreeSha(
        repository.full_name,
        commit.commit.tree.sha,
        path
      );
      const { tree, truncated } = await getTree(
        repository.full_name,
        scopeTreeSha,
        true
      );
      if (truncated) {
        throw new Error(
          `There are too many files in ${describeSourceLocation(linked)} for loadout to search for Skills. Link to the folder of the Skill you want instead.`
        );
      }
      const folderTreeShas = new Map([
        ["", scopeTreeSha],
        ...tree
          .filter((entry) => entry.type === "tree")
          .map((entry): [string, string] => [entry.path, entry.sha]),
      ]);

      async function describeSkillFolder(
        folder: string
      ): Promise<DiscoveredSkillFolder> {
        const folderPath = joinPath(path, folder);
        if (folderPath !== "" && !isSafeSkillFilePath(folderPath)) {
          return {
            supported: false,
            path: folderPath,
            problem: unsafeSkillFilePathMessage(folderPath),
          };
        }
        const blobs = blobsInFolder(tree, folder);
        const symlink = blobs.find((entry) => entry.mode === symlinkFileMode);
        if (symlink) {
          return {
            supported: false,
            path: folderPath,
            problem: symlinkMessage(symlink.path),
          };
        }
        const treeSha = folderTreeShas.get(folder);
        if (treeSha === undefined) {
          throw new Error(
            `GitHub didn't list the ${folderPath} folder of ${repository.full_name}. Try again later.`
          );
        }
        const source: SkillSource = {
          ...linked,
          path: folderPath,
          commitSha: commit.sha,
          treeSha,
        };
        return {
          supported: true,
          source,
          paths: blobs.map((entry) => entry.path),
          entryPoint: await downloadFile(source, skillEntryPoint),
        };
      }

      return {
        ...linked,
        skillFolders: await Promise.all(
          outermostSkillFolders(tree).map(describeSkillFolder)
        ),
      };
    },
    fetchPinned,
  };
}
