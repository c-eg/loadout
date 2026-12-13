import type { SkillSource } from "../api";
import { assertSafeSkillFilePath } from "../skills/skill-folder";
import { parseGitHubRepositoryInput } from "./github-repository-input";
import type { SkillFile, SourceAdapter } from "./source-adapter";

export interface GitHubSourceAdapterOptions {
  apiBaseUrl?: string;
  rawBaseUrl?: string;
}

interface RepositoryJson {
  full_name: string;
  default_branch: string;
  html_url: string;
}

interface BranchJson {
  commit: { sha: string; commit: { tree: { sha: string } } };
}

interface TreeJson {
  tree: { path: string; mode: string; type: string }[];
  truncated?: boolean;
}

const defaultApiBaseUrl = "https://api.github.com";
const defaultRawBaseUrl = "https://raw.githubusercontent.com";
const executableFileMode = "100755";
const symlinkFileMode = "120000";
const userAgentHeaders = { "User-Agent": "loadout" };
const apiHeaders = {
  ...userAgentHeaders,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
};

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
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

export function createGitHubSourceAdapter({
  apiBaseUrl = defaultApiBaseUrl,
  rawBaseUrl = defaultRawBaseUrl,
}: GitHubSourceAdapterOptions = {}): SourceAdapter {
  async function getJson<T>(
    path: string,
    notFoundMessage?: string
  ): Promise<T> {
    const response = await send(`${apiBaseUrl}${path}`, apiHeaders);
    if (response.status === 404 && notFoundMessage) {
      throw new Error(notFoundMessage);
    }
    if (!response.ok) {
      throw unexpectedResponseError(response);
    }
    return (await response.json()) as T;
  }

  async function downloadFile(
    source: SkillSource,
    path: string
  ): Promise<Uint8Array> {
    const response = await send(
      `${rawBaseUrl}/${encodePath(source.repository)}/${source.commitSha}/${encodePath(path)}`,
      userAgentHeaders
    );
    if (!response.ok) {
      throw unexpectedResponseError(response);
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  async function fetchPinned(source: SkillSource): Promise<SkillFile[]> {
    const { tree, truncated } = await getJson<TreeJson>(
      `/repos/${encodePath(source.repository)}/git/trees/${source.treeSha}?recursive=1`
    );
    if (truncated) {
      throw new Error(
        `${source.repository} has too many files for loadout to fetch as a single Skill.`
      );
    }
    const blobs = tree.filter((entry) => entry.type === "blob");
    for (const entry of blobs) {
      if (entry.mode === symlinkFileMode) {
        throw new Error(
          `This Source contains a symbolic link (${entry.path}), which loadout doesn't support.`
        );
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
    async fetchLatest(sourceInput) {
      const repositoryName = parseGitHubRepositoryInput(sourceInput);
      if (!repositoryName) {
        throw new Error(
          "Enter a GitHub repository link, such as https://github.com/owner/repo, or its owner/repo shorthand."
        );
      }
      const { owner, repo } = repositoryName;
      const repository = await getJson<RepositoryJson>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        `There's no public GitHub repository at ${owner}/${repo}.`
      );
      const branch = await getJson<BranchJson>(
        `/repos/${encodePath(repository.full_name)}/branches/${encodeURIComponent(repository.default_branch)}`
      );
      const source: SkillSource = {
        repository: repository.full_name,
        url: repository.html_url,
        branch: repository.default_branch,
        commitSha: branch.commit.sha,
        treeSha: branch.commit.commit.tree.sha,
      };
      return { source, files: await fetchPinned(source) };
    },
    fetchPinned,
  };
}
