import {
  GitHubRateLimitError,
  type GitHubRequestAllowance,
} from "../library/github-allowance-file";
import { readGitHubObservation } from "./github-rate-limit";
import { messageOf } from "../../shared/error-message";
import { describeSourceLocation } from "../../shared/source-location";
import {
  PublicRepositoryNotFound,
  type LinkedSource,
  type SkillSource,
} from "../api";
import { skillEntryPoint } from "../skills/folder-contents";
import {
  assertSafeSkillFilePath,
  isSafeSkillFilePath,
  unsafeSkillFilePathMessage,
} from "../skills/skill-folder";
import { inspectSkill } from "../skills/skill-inspector";
import { parseGitHubSourceLink } from "./github-source-link";
import type { GitHubFetch } from "./github-device-flow";
import { SourceNetworkError, SourceUnavailableError } from "./source-adapter";
import {
  createGitHubSession,
  GitHubAuthorizationError,
  type ActiveCredential,
  type GitHubSignInOptions,
} from "./github-session";
import type {
  SkillFile,
  SourceAdapter,
  SourceDiscovery,
} from "./source-adapter";

export interface GitHubSourceAdapterOptions {
  apiBaseUrl?: string;
  rawBaseUrl?: string;
  signIn?: GitHubSignInOptions;
  request?: GitHubFetch;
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

interface BranchSnapshot {
  commit: CommitJson;
  etag: string | null;
  trees: Map<string, TreeEntryJson[]>;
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

function joinPath(...parts: string[]): string {
  return parts.filter(Boolean).join("/");
}

function symlinkMessage(path: string): string {
  return `This Skill contains a symbolic link (${path}), which Loadout doesn't support.`;
}

async function send(
  request: GitHubFetch,
  url: string,
  headers: Record<string, string>
): Promise<Response> {
  try {
    const signal = AbortSignal.timeout(60000);
    const anonymous = !headers.Authorization;
    const response = await request(url, {
      headers,
      redirect: anonymous ? "manual" : "error",
      signal,
    });
    // GitHub returns a permanent API redirect for renamed public repositories.
    if (
      anonymous &&
      response.status === 301 &&
      /^\/repos\/[^/]+\/[^/]+$/.test(new URL(url).pathname)
    ) {
      const location = response.headers.get("location");
      const next = location && URL.parse(location, url);
      if (
        next &&
        next.origin === defaultApiBaseUrl &&
        new URL(url).origin === defaultApiBaseUrl
      ) {
        return await request(next.href, { headers, redirect: "error", signal });
      }
    }
    return response;
  } catch (error) {
    if (
      error instanceof Error &&
      error.cause instanceof Error &&
      error.cause.message === "unexpected redirect"
    ) {
      throw new SourceUnavailableError(
        "The repository or branch has moved. Check its new address before adding it again.",
        { cause: error }
      );
    }
    return unreachable(error);
  }
}

function unreachable(cause: unknown): never {
  throw new SourceNetworkError(
    "GitHub couldn't be reached. Check your internet connection and try again.",
    { cause }
  );
}

async function readJson<T>(response: Response): Promise<T> {
  // The connection can still fail after headers arrive. Keep malformed JSON
  // separate from a transport interruption.
  const body = await response.text().catch(unreachable);
  return JSON.parse(body) as T;
}
function unexpectedResponseError(
  response: Response,
  unavailableMessage?: string
): Error {
  if ([301, 403, 404, 410].includes(response.status)) {
    return new SourceUnavailableError(
      unavailableMessage ??
        `GitHub couldn't find the requested files (HTTP ${response.status}). Check the repository address and your access.`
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

interface CandidateFolder {
  path: string;
  blobs: TreeEntryJson[];
  children: CandidateFolder[];
}

const maxConcurrentDownloads = 6;

async function downloadInBatches<T, R>(
  queue: T[],
  download: (item: T) => Promise<R>,
  mode: "check" | "manual" = "manual"
) {
  const results: R[] = [];
  // Discovery may enqueue more folders while the current batch is running.
  for (let start = 0; start < queue.length;) {
    const batch = queue.slice(start, start + maxConcurrentDownloads);
    start += batch.length;
    const pending = batch.map(download);
    try {
      results.push(...(await Promise.all(pending)));
    } catch (error) {
      if (mode === "check") {
        // A missing file must not hide a later limit or interruption from
        // another request already in flight.
        const failures = (await Promise.allSettled(pending)).filter(
          (item) => item.status === "rejected"
        );
        const interruption =
          failures.find(
            ({ reason }) => reason instanceof GitHubRateLimitError
          ) ??
          failures.find(
            ({ reason }) => !(reason instanceof SourceUnavailableError)
          );
        if (interruption) throw interruption.reason;
      }
      throw error;
    }
  }
  return results;
}

function* containingFolders(path: string) {
  yield "";
  let slash = path.indexOf("/");
  while (slash > 0) {
    yield path.slice(0, slash);
    slash = path.indexOf("/", slash + 1);
  }
}

// Index each blob under its candidate ancestors. A valid Skill owns its
// entire subtree, so we only need to inspect children of rejected folders.
function indexSkillFolders(
  tree: TreeEntryJson[],
  exact: boolean
): CandidateFolder[] {
  const candidates = new Map<string, CandidateFolder>();
  for (const entry of tree) {
    const path = folderHoldingEntryPoint(entry);
    if (path !== undefined && (!exact || path === "")) {
      candidates.set(path, { path, blobs: [], children: [] });
    }
  }

  const roots: CandidateFolder[] = [];
  for (const entry of tree) {
    if (entry.type !== "blob") {
      continue;
    }
    let parent: CandidateFolder | undefined;
    for (const path of containingFolders(entry.path)) {
      const candidate = candidates.get(path);
      if (!candidate) {
        continue;
      }
      const relativePath =
        path === "" ? entry.path : entry.path.slice(path.length + 1);
      candidate.blobs.push({ ...entry, path: relativePath });
      if (relativePath === skillEntryPoint) {
        (parent?.children ?? roots).push(candidate);
      }
      parent = candidate;
    }
  }
  return roots;
}

function scopedFolderOnDefaultBranch(
  repository: RepositoryJson,
  segments: string[] | undefined
): string {
  if (!segments) {
    return "";
  }
  const decoded = segments.flatMap((segment) => segment.split("/"));
  const branchSegments = repository.default_branch.split("/");
  const matchesDefaultBranch =
    decoded.length >= branchSegments.length &&
    branchSegments.every((segment, index) => decoded[index] === segment);
  if (!matchesDefaultBranch) {
    throw new Error(
      `Loadout only installs Skills from ${repository.full_name}'s default branch (${repository.default_branch}). Paste a link to the repository or a folder on ${repository.default_branch} instead.`
    );
  }
  return decoded.slice(branchSegments.length).join("/");
}

export function createGitHubConnection(
  options: GitHubSourceAdapterOptions = {}
) {
  // Endpoint overrides are for anonymous development fixtures only.
  const signIn =
    options.apiBaseUrl || options.rawBaseUrl ? undefined : options.signIn;
  const session = createGitHubSession(signIn, options.request);
  // Never reuse private branch data across sign-ins. Immutable tree listings
  // live only as long as the branch snapshot they describe.
  const anonymous = {};
  const branchCaches = new WeakMap<object, Map<string, BranchSnapshot>>();

  return {
    gitHub: session.account,
    createSourceAdapter: (
      allowance: GitHubRequestAllowance,
      mode: "check" | "manual"
    ) =>
      createGitHubSourceAdapter(
        options,
        session,
        allowance,
        mode,
        anonymous,
        branchCaches
      ),
  };
}

function createGitHubSourceAdapter(
  {
    apiBaseUrl = defaultApiBaseUrl,
    rawBaseUrl = defaultRawBaseUrl,
    // Look fetch up per request, like the GitHub session does, so a test
    // harness that replaces it in the main process routes every request.
    request = (url, init) => fetch(url, init),
  }: GitHubSourceAdapterOptions,
  session: ReturnType<typeof createGitHubSession>,
  allowance: GitHubRequestAllowance,
  mode: "check" | "manual",
  anonymous: object,
  branchCaches: WeakMap<object, Map<string, BranchSnapshot>>
): SourceAdapter {
  async function get(path: string, publicFileUrl?: string) {
    return getWithCredential(path, await session.currentCredential(), {
      publicFileUrl,
    });
  }

  async function getWithCredential(
    path: string,
    credential: ActiveCredential | undefined,
    { publicFileUrl, etag }: { publicFileUrl?: string; etag?: string | null }
  ) {
    const raw = !credential && publicFileUrl;
    const release = raw
      ? undefined
      : allowance.beforeRequest(credential?.login, mode);
    function sendApiRequest(current: ActiveCredential | undefined) {
      return send(request, `${apiBaseUrl}${path}`, {
        ...apiHeaders,
        ...(etag && { "If-None-Match": etag }),
        ...(current && {
          Authorization: `Bearer ${current.accessToken}`,
        }),
        ...(publicFileUrl && { Accept: "application/vnd.github.raw+json" }),
      });
    }
    let response: Response;
    try {
      response = raw
        ? await send(request, publicFileUrl, userAgentHeaders)
        : await sendApiRequest(credential);
      if (credential?.refresh && response.status === 401) {
        // GitHub can expire the token before our local deadline. Retry once.
        credential = await session.currentCredential(credential);
        if (!credential) throw new GitHubAuthorizationError();
        response = await sendApiRequest(credential);
      }
      if (credential && response.status === 401) {
        await session.invalidate(credential);
        throw new GitHubAuthorizationError();
      }
      const observation = await readGitHubObservation(
        response,
        raw ? "raw" : "rest"
      );
      const retryAt = await allowance.observe(observation, credential?.login);
      if (retryAt !== undefined) {
        const { kind } = await session.account.getGitHubStatus();
        const hint =
          !credential &&
          (kind === "signed-out" || kind === "reauthorize") &&
          (await session.canStoreSignIn())
            ? " Sign in with GitHub in Settings for higher rate limits."
            : "";
        throw new GitHubRateLimitError(retryAt, hint);
      }
    } finally {
      release?.();
    }
    return response;
  }

  async function getRepository(repository: string) {
    const credential = await session.currentCredential();
    const response = await getWithCredential(
      `/repos/${encodePath(repository)}`,
      credential,
      {}
    );
    if (response.status === 404) {
      if (!credential)
        throw new PublicRepositoryNotFound(
          repository,
          await session.canStoreSignIn()
        );
      throw new Error(
        `GitHub couldn't find ${repository}. Check the owner and repository name and make sure both you and the Loadout GitHub App have access.`
      );
    }
    if (!response.ok) throw unexpectedResponseError(response);
    return readJson<RepositoryJson>(response);
  }

  async function getBranch(
    repository: string,
    branch: string
  ): Promise<BranchSnapshot> {
    const credential = await session.currentCredential();
    const account = credential?.sessionKey ?? anonymous;
    const cache =
      branchCaches.get(account) ?? new Map<string, BranchSnapshot>();
    branchCaches.set(account, cache);
    const path = `/repos/${encodePath(repository)}/branches/${encodePath(branch)}`;
    const previous = cache.get(path);
    const response = await getWithCredential(path, credential, {
      etag: previous?.etag,
    });
    if (response.status === 304 && previous) return previous;
    if (response.status === 301) {
      throw new SourceUnavailableError(
        `The repository or branch at ${repository} has moved. Check its new address before adding it again.`
      );
    }
    if (!response.ok)
      throw unexpectedResponseError(
        response,
        `GitHub couldn't find the ${branch} branch of ${repository}. The repository may have moved, been deleted or become private. Check its address and your access, or sign in through Settings.`
      );
    const { commit } = await readJson<BranchJson>(response);
    const snapshot = {
      commit,
      etag: response.headers.get("etag"),
      trees: new Map<string, TreeEntryJson[]>(),
    };
    cache.set(path, snapshot);
    return snapshot;
  }

  async function getTree(
    repository: string,
    treeSha: string,
    recursive: boolean
  ): Promise<TreeJson> {
    const response = await get(
      `/repos/${encodePath(repository)}/git/trees/${encodeURIComponent(treeSha)}${recursive ? "?recursive=1" : ""}`
    );
    if (response.status === 404)
      throw new SourceUnavailableError(
        `GitHub couldn't find the files of ${repository}. Check the repository address and your access.`
      );
    if (!response.ok) throw unexpectedResponseError(response);
    return readJson<TreeJson>(response);
  }

  async function downloadFile(
    source: SkillSource,
    entry: TreeEntryJson
  ): Promise<Uint8Array> {
    const response = await get(
      `/repos/${encodePath(source.repository)}/git/blobs/${encodeURIComponent(entry.sha)}`,
      `${rawBaseUrl}/${encodePath(source.repository)}/${encodeURIComponent(source.commitSha)}/${encodePath(joinPath(source.path, entry.path))}`
    );
    if (!response.ok) {
      throw unexpectedResponseError(response);
    }
    return new Uint8Array(await response.arrayBuffer().catch(unreachable));
  }

  async function listTree(
    repository: string,
    sha: string,
    trees: Map<string, TreeEntryJson[]>
  ) {
    const tree = trees.get(sha) ?? (await getTree(repository, sha, false)).tree;
    trees.set(sha, tree);
    return tree;
  }

  async function findFolderTreeSha(
    repository: string,
    rootTreeSha: string,
    path: string,
    trees = new Map<string, TreeEntryJson[]>()
  ): Promise<string> {
    let treeSha = rootTreeSha;
    for (const name of path.split("/").filter(Boolean)) {
      const tree = await listTree(repository, treeSha, trees);
      const folder = tree.find(
        (entry) => entry.type === "tree" && entry.path === name
      );
      if (!folder) {
        throw new SourceUnavailableError(
          `There's no folder at ${path} in ${repository}. Check whether it was moved or deleted.`
        );
      }
      treeSha = folder.sha;
    }
    return treeSha;
  }

  async function fetchPreviewedRevision(
    source: SkillSource,
    onFileDownloaded?: () => void
  ): Promise<SkillFile[]> {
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
        `There are too many files in ${describeSourceLocation(source)} for Loadout to fetch as a single Skill.`
      );
    }
    const blobs = tree.filter((entry) => entry.type === "blob");
    for (const entry of blobs) {
      if (entry.mode === symlinkFileMode) {
        throw new Error(symlinkMessage(entry.path));
      }
      assertSafeSkillFilePath(entry.path);
    }
    try {
      return await downloadInBatches(
        blobs,
        async (entry) => {
          const content = await downloadFile(source, entry);
          onFileDownloaded?.();
          return {
            path: entry.path,
            content,
            executable: entry.mode === executableFileMode,
          };
        },
        mode
      );
    } finally {
      // Other files in a failed batch can still finish after we reject.
      onFileDownloaded = undefined;
    }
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
      let repository: RepositoryJson;
      try {
        repository = await getRepository(`${owner}/${repo}`);
      } catch (error) {
        if (error instanceof GitHubAuthorizationError) throw error;
        if (link.target?.kind === "unsupported-ref") {
          throw new Error(
            `Loadout only installs Skills from a repository's default branch, not from a specific ${link.target.refKind}. Paste a link to the repository or a folder on its default branch instead.`,
            { cause: error }
          );
        }
        throw error;
      }
      if (link.target?.kind === "unsupported-ref") {
        throw new Error(
          `Loadout only installs Skills from ${repository.full_name}'s default branch (${repository.default_branch}), not from a specific ${link.target.refKind}. Paste a link to the repository or a folder on ${repository.default_branch} instead.`
        );
      }
      const path = scopedFolderOnDefaultBranch(
        repository,
        link.target?.segments
      );
      const { commit } = await getBranch(
        repository.full_name,
        repository.default_branch
      );
      const linked: LinkedSource = {
        repository: repository.full_name,
        url: repository.html_url,
        path,
        branch: repository.default_branch,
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
          `There are too many files in ${describeSourceLocation(linked)} for Loadout to search for Skills. Link to the folder of the Skill you want instead.`
        );
      }
      const folderTreeShas = new Map([
        ["", scopeTreeSha],
        ...tree
          .filter((entry) => entry.type === "tree")
          .map((entry): [string, string] => [entry.path, entry.sha]),
      ]);

      const discovery: SourceDiscovery = {
        ...linked,
        skills: [],
        rejectedFolders: [],
      };
      const queue = indexSkillFolders(
        tree,
        link.target?.kind === "entry-point"
      );

      async function inspectFolder(folder: CandidateFolder) {
        const folderPath = joinPath(path, folder.path);
        function reject(problem: string) {
          discovery.rejectedFolders.push({ path: folderPath, problem });
          queue.push(...folder.children);
        }
        if (folderPath !== "" && !isSafeSkillFilePath(folderPath)) {
          return reject(unsafeSkillFilePathMessage(folderPath));
        }
        const symlink = folder.blobs.find(
          (entry) => entry.mode === symlinkFileMode
        );
        if (symlink) {
          return reject(symlinkMessage(symlink.path));
        }
        const treeSha = folderTreeShas.get(folder.path);
        if (treeSha === undefined) {
          return reject(
            `GitHub didn't list the ${folderPath} folder of ${linked.repository}. Try again later.`
          );
        }
        const source: SkillSource = {
          ...linked,
          path: folderPath,
          commitSha: commit.sha,
          treeSha,
        };
        let entryPoint: Uint8Array;
        try {
          entryPoint = await downloadFile(
            source,
            folder.blobs.find((entry) => entry.path === skillEntryPoint)!
          );
        } catch (error) {
          if (error instanceof GitHubAuthorizationError) throw error;
          return reject(messageOf(error));
        }
        const inspection = inspectSkill(
          folder.blobs.map((entry) => entry.path),
          entryPoint
        );
        if (!inspection.valid) {
          return reject(inspection.problem);
        }
        discovery.skills.push({ ...inspection.skill, source });
      }

      await downloadInBatches(queue, inspectFolder);
      discovery.skills.sort((a, b) => (a.source.path < b.source.path ? -1 : 1));
      discovery.rejectedFolders.sort((a, b) => (a.path < b.path ? -1 : 1));
      return discovery;
    },
    fetchPreviewedRevision,
    compareUrl({ repository, commitSha }, incoming) {
      return `https://github.com/${encodePath(repository)}/compare/${encodeURIComponent(commitSha)}...${encodeURIComponent(incoming)}`;
    },
    createUpdateCheck() {
      const branches = new Map<string, Promise<BranchSnapshot>>();
      return async ({ repository, branch, path, treeSha, commitSha }) => {
        const key = `${repository}/${branch}`;
        const pending = branches.get(key) ?? getBranch(repository, branch);
        branches.set(key, pending);
        const { commit, trees } = await pending;
        if (commit.sha === commitSha) return;
        const latest = await findFolderTreeSha(
          repository,
          commit.commit.tree.sha,
          path,
          trees
        );
        if (latest === treeSha) return;
        const entries = await listTree(repository, latest, trees);
        if (
          !entries.some(
            (entry) => entry.type === "blob" && entry.path === skillEntryPoint
          )
        ) {
          throw new SourceUnavailableError(
            `No SKILL.md remains in ${joinPath(repository, path)}. Check whether the Skill moved.`
          );
        }
        return {
          kind: "available",
          treeSha: latest,
          commitSha: commit.sha,
        };
      };
    },
  };
}
