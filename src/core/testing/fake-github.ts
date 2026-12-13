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
  files: Record<string, FakeFile>;
  defaultBranch?: string;
  truncated?: boolean;
}

export interface FakeCommit {
  commitSha: string;
  treeSha: string;
}

export interface FakeGitHub {
  readonly apiBaseUrl: string;
  readonly rawBaseUrl: string;
  publish(fullName: string, repository: FakeRepository): FakeCommit;
  simulateRateLimit(): void;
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

interface StoredRepository {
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

function sha1(...parts: (string | Buffer)[]): string {
  const hash = createHash("sha1");
  for (const part of parts) {
    hash.update(part);
  }
  return hash.digest("hex");
}

function gitBlobSha(content: Buffer): string {
  return sha1(`blob ${content.length}\0`, content);
}

function toStoredFile(file: FakeFile): StoredFile {
  if (typeof file === "string") {
    return { content: Buffer.from(file, "utf8"), mode: "100644" };
  }
  const mode = file.symlink ? "120000" : file.executable ? "100755" : "100644";
  return { content: Buffer.from(file.content, "utf8"), mode };
}

function parentDirectories(path: string): string[] {
  const segments = path.split("/").slice(0, -1);
  return segments.map((_, index) => segments.slice(0, index + 1).join("/"));
}

function treeEntriesFor(files: Map<string, StoredFile>): TreeEntry[] {
  const directories = new Set([...files.keys()].flatMap(parentDirectories));
  const directoryEntries: TreeEntry[] = [...directories].map((path) => ({
    path,
    mode: "040000",
    type: "tree",
    sha: sha1(`tree ${path}`),
  }));
  const blobEntries: TreeEntry[] = [...files].map(([path, file]) => ({
    path,
    mode: file.mode,
    type: "blob",
    sha: gitBlobSha(file.content),
    size: file.content.length,
  }));
  return [...directoryEntries, ...blobEntries].toSorted((a, b) =>
    a.path < b.path ? -1 : 1
  );
}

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

export async function startFakeGitHub(): Promise<FakeGitHub> {
  const repositories = new Map<string, StoredRepository>();
  const commits = new Map<string, StoredCommit>();
  const trees = new Map<string, { entries: TreeEntry[]; truncated: boolean }>();
  let commitCount = 0;
  let rateLimited = false;

  const findRepository = (owner: string, repo: string) =>
    repositories.get(`${owner}/${repo}`.toLowerCase());

  function serveApi(segments: string[], response: ServerResponse) {
    if (rateLimited) {
      response.writeHead(403, {
        "content-type": "application/json",
        "x-ratelimit-remaining": "0",
      });
      response.end(JSON.stringify({ message: "API rate limit exceeded" }));
      return;
    }
    const [resource, owner = "", repo = "", ...rest] = segments;
    const repository =
      resource === "repos" ? findRepository(owner, repo) : undefined;
    if (!repository) {
      sendNotFound(response);
      return;
    }
    if (rest.length === 0) {
      sendJson(response, 200, {
        full_name: repository.fullName,
        default_branch: repository.defaultBranch,
        html_url: `https://github.com/${repository.fullName}`,
        private: false,
      });
      return;
    }
    if (rest[0] === "branches" && rest.length === 2) {
      const branch = rest[1] ?? "";
      const commitSha = repository.branches.get(branch);
      const commit = commitSha ? commits.get(commitSha) : undefined;
      if (!commitSha || !commit) {
        sendJson(response, 404, { message: "Branch not found", status: "404" });
        return;
      }
      sendJson(response, 200, {
        name: branch,
        commit: { sha: commitSha, commit: { tree: { sha: commit.treeSha } } },
      });
      return;
    }
    if (rest[0] === "git" && rest[1] === "trees" && rest.length === 3) {
      const treeSha = rest[2] ?? "";
      const tree = trees.get(treeSha);
      if (!tree) {
        sendNotFound(response);
        return;
      }
      sendJson(response, 200, {
        sha: treeSha,
        tree: tree.entries,
        truncated: tree.truncated,
      });
      return;
    }
    sendNotFound(response);
  }

  function serveRaw(segments: string[], response: ServerResponse) {
    const [owner = "", repo = "", commitSha = "", ...pathSegments] = segments;
    const file =
      findRepository(owner, repo) &&
      commits.get(commitSha)?.files.get(pathSegments.join("/"));
    if (!file) {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("404: Not Found");
      return;
    }
    response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    response.end(file.content);
  }

  const server = createServer(
    (request: IncomingMessage, response: ServerResponse) => {
      const url = new URL(request.url ?? "/", "http://fake-github");
      const [area, ...segments] = url.pathname
        .split("/")
        .filter(Boolean)
        .map(decodeURIComponent);
      if (area === "api") {
        serveApi(segments, response);
      } else if (area === "raw") {
        serveRaw(segments, response);
      } else {
        sendNotFound(response);
      }
    }
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  let closed = false;

  return {
    apiBaseUrl: `${origin}/api`,
    rawBaseUrl: `${origin}/raw`,

    publish(fullName, { files, defaultBranch = "main", truncated = false }) {
      const storedFiles = new Map(
        Object.entries(files).map(([path, file]) => [path, toStoredFile(file)])
      );
      const entries = treeEntriesFor(storedFiles);
      const treeSha = sha1(JSON.stringify(entries));
      commitCount += 1;
      const commitSha = sha1(`commit ${treeSha} ${commitCount}`);
      trees.set(treeSha, { entries, truncated });
      commits.set(commitSha, { treeSha, files: storedFiles });
      const key = fullName.toLowerCase();
      const repository = repositories.get(key) ?? {
        fullName,
        defaultBranch,
        branches: new Map<string, string>(),
      };
      repository.branches.set(defaultBranch, commitSha);
      repositories.set(key, repository);
      return { commitSha, treeSha };
    },

    simulateRateLimit() {
      rateLimited = true;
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
