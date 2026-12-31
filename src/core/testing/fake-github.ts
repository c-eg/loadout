import { createHash } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

export type FakeFile =
  string | { content: string; executable?: boolean; symlink?: boolean };

export interface FakeRepository {
  private?: boolean;
  files: Record<string, FakeFile>;
  defaultBranch?: string;
  branch?: string;
  truncated?: boolean;
}

export interface FakeCommit {
  commitSha: string;
  treeSha: string;
  treeShaOf(folder: string): string;
}

export interface FakeGitHub {
  readonly branchRequests: Array<{ ifNoneMatch?: string; status: number }>;
  // The path of every API request, such as /repos/acme/tools.
  readonly apiRequests: string[];
  // Where both of the others start.
  readonly origin: string;
  readonly apiBaseUrl: string;
  readonly rawBaseUrl: string;
  publish(fullName: string, repository: FakeRepository): FakeCommit;
  simulateRateLimit(retryAfterSeconds?: number): void;
  pauseResponsesUntil(resume: Promise<void>, treeSha?: string): void;
  // Accepts a token as an account's, which can then read every private repository.
  acceptToken(token: string, login: string): void;
  rejectToken(token: string): void;
  // Refuses an organization's repositories until the user has authorized the
  // token for it. The header is what GitHub sends along.
  requireSso(owner: string, header: string): void;
  authorizeSso(owner: string): void;
  close(): Promise<void>;
}

interface StoredFile {
  content: Buffer;
  mode: "100644" | "100755" | "120000";
}

interface StoredCommit {
  treeSha: string;
  files: Map<string, StoredFile>;
}

interface StoredTree {
  files: Map<string, StoredFile>;
  truncated: boolean;
}

interface StoredRepository {
  private: boolean;
  fullName: string;
  defaultBranch: string;
  branches: Map<string, string>;
}

interface TreeEntry {
  path: string;
  mode: string;
  type: "blob" | "tree";
  sha: string;
  size?: number;
}

function sha1(...parts: Array<string | Buffer>): string {
  const hash = createHash("sha1");

  for (const part of parts) {
    hash.update(part);
  }

  return hash.digest("hex");
}

export function gitBlobSha(content: Buffer): string {
  return sha1(`blob ${content.length}\0`, content);
}

function toStoredFile(file: FakeFile): StoredFile {
  if (typeof file === "string") {
    return { content: Buffer.from(file, "utf8"), mode: "100644" };
  }

  const fileMode = file.executable ? "100755" : "100644";

  return {
    content: Buffer.from(file.content, "utf8"),
    mode: file.symlink ? "120000" : fileMode,
  };
}

function parentDirectories(path: string): string[] {
  const segments = path.split("/").slice(0, -1);

  return segments.map((_, index) => segments.slice(0, index + 1).join("/"));
}

function filesInFolder(
  files: Map<string, StoredFile>,
  folder: string
): Map<string, StoredFile> {
  const prefix = `${folder}/`;

  return new Map(
    [...files]
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, file]) => [path.slice(prefix.length), file])
  );
}

function treeShaFor(files: Map<string, StoredFile>): string {
  const lines = [...files]
    .map(([path, file]) => `${file.mode} ${gitBlobSha(file.content)} ${path}`)
    .toSorted();

  return sha1(`tree\n${lines.join("\n")}`);
}

function treeEntriesFor(
  files: Map<string, StoredFile>,
  recursive: boolean
): TreeEntry[] {
  const directories = new Set([...files.keys()].flatMap(parentDirectories));
  const directoryEntries: TreeEntry[] = [...directories].map((path) => ({
    path,
    mode: "040000",
    type: "tree",
    sha: treeShaFor(filesInFolder(files, path)),
  }));
  const blobEntries: TreeEntry[] = [...files].map(([path, file]) => ({
    path,
    mode: file.mode,
    type: "blob",
    sha: gitBlobSha(file.content),
    size: file.content.length,
  }));

  return [...directoryEntries, ...blobEntries]
    .filter((entry) => recursive || !entry.path.includes("/"))
    .toSorted((a, b) => (a.path < b.path ? -1 : 1));
}

// Not true of an answer that is passed on, because its body is whole by then.
const transferHeaders = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "transfer-encoding",
]);

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function sendNotFound(response: ServerResponse) {
  sendJson(response, 404, {
    message: "Not Found",
    documentation_url: "https://docs.github.com/rest",
    status: "404",
  });
}

// What has been published, and the branches, commits and trees it is found by.
function createFakeRepositories() {
  const repositories = new Map<string, StoredRepository>();
  const commits = new Map<string, StoredCommit>();
  const trees = new Map<string, StoredTree>();
  let commitCount = 0;

  function storeTree(files: Map<string, StoredFile>, truncated: boolean) {
    const treeSha = treeShaFor(files);
    trees.set(treeSha, { files, truncated });

    return treeSha;
  }

  return {
    find(owner: string, repo: string) {
      return repositories.get(`${owner}/${repo}`.toLowerCase());
    },
    findCommit: (sha: string) => commits.get(sha),
    findTree: (sha: string) => trees.get(sha),
    findBlob(sha: string) {
      return [...commits.values()]
        .flatMap(({ files }) => [...files.values()])
        .find(({ content }) => gitBlobSha(content) === sha);
    },

    publish(
      fullName: string,
      {
        files,
        defaultBranch,
        branch,
        truncated = false,
        private: isPrivate = false,
      }: FakeRepository
    ): FakeCommit {
      const storedFiles = new Map(
        Object.entries(files).map(([path, file]) => [path, toStoredFile(file)])
      );
      const treeSha = storeTree(storedFiles, truncated);
      const folderTreeShas = new Map(
        [...new Set([...storedFiles.keys()].flatMap(parentDirectories))].map(
          (folder) => [
            folder,
            storeTree(filesInFolder(storedFiles, folder), false),
          ]
        )
      );
      commitCount += 1;
      const commitSha = sha1(`commit ${treeSha} ${commitCount}`);
      commits.set(commitSha, { treeSha, files: storedFiles });
      const key = fullName.toLowerCase();
      const repository = repositories.get(key) ?? {
        private: isPrivate,
        fullName,
        defaultBranch: defaultBranch ?? "main",
        branches: new Map<string, string>(),
      };
      repository.private = isPrivate;

      if (defaultBranch) {
        repository.defaultBranch = defaultBranch;
      }

      repository.branches.set(branch ?? repository.defaultBranch, commitSha);
      repositories.set(key, repository);

      return {
        commitSha,
        treeSha,
        treeShaOf(folder) {
          const folderTreeSha = folderTreeShas.get(folder);

          if (!folderTreeSha) {
            throw new Error(`The published files have no ${folder} folder.`);
          }

          return folderTreeSha;
        },
      };
    },
  };
}

// Answers for one repository, once it is clear the request may read it.
function createRepositoryApi(
  repositories: ReturnType<typeof createFakeRepositories>,
  branchRequests: FakeGitHub["branchRequests"]
) {
  function sendBranch(
    response: ServerResponse,
    repository: StoredRepository,
    branch: string,
    ifNoneMatch?: string
  ) {
    const commitSha = repository.branches.get(branch);
    const commit = commitSha ? repositories.findCommit(commitSha) : undefined;

    if (!commitSha || !commit) {
      sendJson(response, 404, { message: "Branch not found", status: "404" });

      return;
    }

    const etag = `W/"${commitSha}"`;
    response.setHeader("etag", etag);
    const status = ifNoneMatch === etag ? 304 : 200;
    branchRequests.push({ ifNoneMatch, status });

    if (status === 304) {
      response.writeHead(304).end();

      return;
    }

    sendJson(response, 200, {
      name: branch,
      commit: { sha: commitSha, commit: { tree: { sha: commit.treeSha } } },
    });
  }

  function sendTree(
    response: ServerResponse,
    treeSha: string,
    recursive: boolean
  ) {
    const tree = repositories.findTree(treeSha);

    if (!tree) {
      sendNotFound(response);

      return;
    }

    sendJson(response, 200, {
      sha: treeSha,
      tree: treeEntriesFor(tree.files, recursive),
      truncated: recursive && tree.truncated,
    });
  }

  function sendBlob(response: ServerResponse, sha: string) {
    const file = repositories.findBlob(sha);

    if (file) {
      response.end(file.content);
    } else {
      sendNotFound(response);
    }
  }

  return function serveRepository({
    repository,
    path,
    query,
    headers,
    response,
  }: {
    repository: StoredRepository;
    // What comes after the repository's name.
    path: string[];
    query: URLSearchParams;
    headers: IncomingMessage["headers"];
    response: ServerResponse;
  }) {
    const [area, kind, sha = ""] = path;
    const isGitObject = area === "git" && path.length === 3;

    if (path.length === 0) {
      sendJson(response, 200, {
        full_name: repository.fullName,
        default_branch: repository.defaultBranch,
        html_url: `https://github.com/${repository.fullName}`,
        private: repository.private,
      });
    } else if (area === "branches" && path.length >= 2) {
      const branch = path.slice(1).join("/");
      sendBranch(response, repository, branch, headers["if-none-match"]);
    } else if (isGitObject && kind === "trees") {
      sendTree(response, sha, query.has("recursive"));
    } else if (
      isGitObject &&
      kind === "blobs" &&
      headers.accept === "application/vnd.github.raw+json"
    ) {
      sendBlob(response, sha);
    } else {
      sendNotFound(response);
    }
  };
}

async function passOn(
  ask: (request: RequestInit) => Promise<Response>,
  { headers }: IncomingMessage,
  response: ServerResponse
) {
  const kept = new Headers();

  for (const [name, value] of Object.entries(headers)) {
    if (typeof value === "string" && name !== "host") {
      kept.set(name, value);
    }
  }

  try {
    const answer = await ask({ headers: kept });
    const body = Buffer.from(await answer.arrayBuffer());

    for (const [name, value] of answer.headers) {
      if (!transferHeaders.has(name)) {
        response.setHeader(name, value);
      }
    }

    response.writeHead(answer.status).end(body);
  } catch {
    // As if there were no connection.
    response.destroy();
  }
}

// Without `elsewhere`, a repository that isn't published here doesn't exist.
export async function startFakeGitHub(
  elsewhere?: (
    area: "api" | "raw",
    path: string,
    request: RequestInit
  ) => Promise<Response>
): Promise<FakeGitHub> {
  const branchRequests: FakeGitHub["branchRequests"] = [];
  const apiRequests: string[] = [];
  const repositories = createFakeRepositories();
  const serveRepository = createRepositoryApi(repositories, branchRequests);
  let rateLimited = false;
  let retryAfter: number | undefined;
  let paused: { resume: Promise<void>; treeSha?: string } | undefined;
  const logins = new Map([["gho_fixture", "octocat"]]);
  const ssoHeaders = new Map<string, string>();

  function serveApi(
    segments: string[],
    query: URLSearchParams,
    { headers }: IncomingMessage,
    response: ServerResponse
  ) {
    apiRequests.push(`/${segments.join("/")}`);
    const { authorization } = headers;
    const login = logins.get(authorization?.replace("Bearer ", "") ?? "");

    if (authorization && !login) {
      sendJson(response, 401, { message: "Bad credentials" });

      return;
    }

    if (login && segments.join("/") === "user") {
      sendJson(response, 200, { login });

      return;
    }

    if (rateLimited) {
      if (retryAfter !== undefined) {
        response.setHeader("Retry-After", retryAfter);
      }

      response.setHeader("x-ratelimit-remaining", "0");
      sendJson(response, 403, { message: "API rate limit exceeded" });

      return;
    }

    const [resource, owner = "", repo = "", ...path] = segments;
    const repository =
      resource === "repos" ? repositories.find(owner, repo) : undefined;

    if (!repository || (repository.private && !login)) {
      sendNotFound(response);

      return;
    }

    const sso = login && ssoHeaders.get(owner.toLowerCase());

    if (sso) {
      response.setHeader("X-GitHub-SSO", sso);
      sendJson(response, 403, {
        message:
          "Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization.",
        status: "403",
      });

      return;
    }

    serveRepository({ repository, path, query, headers, response });
  }

  function serveRaw(segments: string[], response: ServerResponse) {
    const [owner = "", repo = "", commitSha = "", ...pathSegments] = segments;
    const file =
      repositories.find(owner, repo)?.private === false &&
      repositories.findCommit(commitSha)?.files.get(pathSegments.join("/"));

    if (!file) {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("404: Not Found");

      return;
    }

    response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    response.end(file.content);
  }

  async function serve(request: IncomingMessage, response: ServerResponse) {
    const requested = request.url ?? "/";
    const url = new URL(requested, "http://fake-github");

    if (
      paused &&
      (!paused.treeSha || url.pathname.endsWith("/trees/" + paused.treeSha))
    ) {
      await paused.resume;
    }

    const [area, ...segments] = url.pathname
      .split("/")
      .filter(Boolean)
      .map(decodeURIComponent);
    const [owner = "", repo = ""] =
      area === "api" ? segments.slice(1) : segments;

    if (
      elsewhere &&
      (area === "api" || area === "raw") &&
      !repositories.find(owner, repo)
    ) {
      const path = requested.slice(area.length + 1);
      await passOn((init) => elsewhere(area, path, init), request, response);
    } else if (area === "api") {
      serveApi(segments, url.searchParams, request, response);
    } else if (area === "raw") {
      serveRaw(segments, response);
    } else {
      sendNotFound(response);
    }
  }

  const server = createServer(
    (request, response) => void serve(request, response)
  );
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  let closed = false;

  return {
    branchRequests,
    apiRequests,
    origin,
    apiBaseUrl: `${origin}/api`,
    rawBaseUrl: `${origin}/raw`,
    publish: repositories.publish,

    pauseResponsesUntil(resume, treeSha) {
      paused = { resume, treeSha };
    },
    simulateRateLimit(retryAfterSeconds) {
      retryAfter = retryAfterSeconds;
      rateLimited = true;
    },
    acceptToken(token, login) {
      logins.set(token, login);
    },
    rejectToken(token) {
      logins.delete(token);
    },
    requireSso(owner, header) {
      ssoHeaders.set(owner.toLowerCase(), header);
    },
    authorizeSso(owner) {
      ssoHeaders.delete(owner.toLowerCase());
    },

    async close() {
      if (closed) {
        return;
      }

      closed = true;
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
