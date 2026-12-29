import { PublicRepositoryNotFound, type SkillSource } from "../api";
import type { GitHubClient } from "./github-client";
import {
  encodePath,
  readJson,
  unexpectedResponseError,
  unreachable,
} from "./github-request";
import type { ActiveCredential, GitHubAccess } from "./github-session";
import { SourceUnavailableError } from "./source-adapter";

export interface RepositoryJson {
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

export interface TreeEntryJson {
  path: string;
  mode: string;
  type: string;
  sha: string;
}

interface TreeJson {
  tree: TreeEntryJson[];
  truncated?: boolean;
}

type TreeListings = Map<string, TreeEntryJson[]>;

export interface BranchSnapshot {
  commit: CommitJson;
  etag: string | null;
  trees: TreeListings;
}

export function joinPath(...parts: string[]): string {
  return parts.filter(Boolean).join("/");
}

// Never reuse private branch data across connections. Immutable tree listings
// live only as long as the branch snapshot they describe.
export function createBranchCache() {
  const anonymous = {};
  const caches = new WeakMap<object, Map<string, BranchSnapshot>>();

  return function cacheFor(credential: ActiveCredential | undefined) {
    const account = credential?.sessionKey ?? anonymous;
    const cache = caches.get(account) ?? new Map<string, BranchSnapshot>();
    caches.set(account, cache);

    return cache;
  };
}

export type BranchCache = ReturnType<typeof createBranchCache>;

export function createGitHubRepositories({
  client,
  access,
  canConnect,
  cacheFor,
  rawBaseUrl,
}: {
  client: GitHubClient;
  access: GitHubAccess;
  canConnect: () => boolean;
  cacheFor: BranchCache;
  rawBaseUrl: string;
}) {
  async function getRepository(repository: string): Promise<RepositoryJson> {
    const credential = await access.credential();
    const response = await client.getWithCredential(
      `/repos/${encodePath(repository)}`,
      credential
    );

    if (response.status === 404) {
      if (!credential) {
        throw new PublicRepositoryNotFound(repository, canConnect());
      }

      throw new Error(
        `GitHub couldn't find ${repository}. Check the owner and repository name, and that @${credential.login} has access.`
      );
    }

    if (!response.ok) {
      throw unexpectedResponseError(response);
    }

    return readJson<RepositoryJson>(response);
  }

  async function getBranch(
    repository: string,
    branch: string
  ): Promise<BranchSnapshot> {
    const credential = await access.credential();
    const cache = cacheFor(credential);
    const path = `/repos/${encodePath(repository)}/branches/${encodePath(branch)}`;
    const previous = cache.get(path);
    const response = await client.getWithCredential(path, credential, {
      etag: previous?.etag,
    });

    if (response.status === 304 && previous) {
      return previous;
    }

    if (response.status === 301) {
      throw new SourceUnavailableError(
        `The repository or branch at ${repository} has moved. Check its new address before adding it again.`
      );
    }

    if (!response.ok) {
      throw unexpectedResponseError(
        response,
        `GitHub couldn't find the ${branch} branch of ${repository}. The repository may have moved, been deleted or become private. Check its address and your access, or connect GitHub CLI in Settings.`
      );
    }

    const { commit } = await readJson<BranchJson>(response);
    const snapshot: BranchSnapshot = {
      commit,
      etag: response.headers.get("etag"),
      trees: new Map(),
    };
    cache.set(path, snapshot);

    return snapshot;
  }

  async function getTree(
    repository: string,
    treeSha: string,
    recursive: boolean
  ): Promise<TreeJson> {
    const response = await client.get(
      `/repos/${encodePath(repository)}/git/trees/${encodeURIComponent(treeSha)}${recursive ? "?recursive=1" : ""}`
    );

    if (response.status === 404) {
      throw new SourceUnavailableError(
        `GitHub couldn't find the files of ${repository}. Check the repository address and your access.`
      );
    }

    if (!response.ok) {
      throw unexpectedResponseError(response);
    }

    return readJson<TreeJson>(response);
  }

  async function listTree(
    repository: string,
    sha: string,
    trees: TreeListings
  ): Promise<TreeEntryJson[]> {
    const tree = trees.get(sha) ?? (await getTree(repository, sha, false)).tree;
    trees.set(sha, tree);

    return tree;
  }

  return {
    getRepository,
    getBranch,
    listTree,

    getWholeTree(repository: string, treeSha: string): Promise<TreeJson> {
      return getTree(repository, treeSha, true);
    },

    async findFolderTreeSha(
      repository: string,
      rootTreeSha: string,
      path: string,
      trees: TreeListings = new Map()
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
    },

    async downloadFile(
      source: SkillSource,
      entry: TreeEntryJson
    ): Promise<Uint8Array> {
      const repository = encodePath(source.repository);
      const response = await client.get(
        `/repos/${repository}/git/blobs/${encodeURIComponent(entry.sha)}`,
        {
          publicFileUrl: `${rawBaseUrl}/${repository}/${encodeURIComponent(source.commitSha)}/${encodePath(joinPath(source.path, entry.path))}`,
        }
      );

      if (!response.ok) {
        throw unexpectedResponseError(response);
      }

      return new Uint8Array(await response.arrayBuffer().catch(unreachable));
    },
  };
}

export type GitHubRepositories = ReturnType<typeof createGitHubRepositories>;
