import { describeSourceLocation } from "../../shared/source-location";
import type { GitHubConnection } from "../api";
import type { SavedGitHubLogin } from "../library/github-connection-file";
import { skillEntryPoint } from "../skills/folder-contents";
import { assertSafeSkillFilePath } from "../skills/skill-file-paths";
import { downloadInBatches } from "./download-batches";
import type {
  CreateSourceAdapter,
  GitHubRequestAllowance,
} from "./github-allowance";
import type { GitHubCli } from "./github-cli";
import { createGitHubClient } from "./github-client";
import { createSkillDiscovery } from "./github-discovery";
import {
  createBranchCache,
  createGitHubRepositories,
  joinPath,
  type BranchCache,
  type BranchSnapshot,
} from "./github-repositories";
import {
  defaultApiBaseUrl,
  defaultRawBaseUrl,
  encodePath,
  type GitHubFetch,
} from "./github-request";
import { createGitHubSession, type GitHubSession } from "./github-session";
import { isSymlink, symlinkMessage } from "./skill-folder-index";
import { SourceUnavailableError, type SourceAdapter } from "./source-adapter";

export interface GitHubSourceAdapterOptions {
  apiBaseUrl?: string;
  rawBaseUrl?: string;
  // Without it, Loadout is always anonymous.
  cli?: GitHubCli;
  request?: GitHubFetch;
}

// Opens GitHub for a profile, which remembers the account the user connected.
export type OpenGitHub = (saved: SavedGitHubLogin) => {
  connection: GitHubConnection;
  createSourceAdapter: CreateSourceAdapter;
};

const executableFileMode = "100755";

export function configureGitHub({
  apiBaseUrl,
  rawBaseUrl,
  cli,
  // Look fetch up per request, so a test harness that replaces it in the main
  // process routes every request.
  request = (url, init) => fetch(url, init),
}: GitHubSourceAdapterOptions = {}): OpenGitHub {
  // Endpoint overrides are for anonymous development fixtures only.
  const overridden = apiBaseUrl || rawBaseUrl;

  return (saved) => {
    const session = createGitHubSession(
      overridden ? undefined : cli,
      saved,
      request
    );
    const branchCache = createBranchCache();

    return {
      connection: session.connection,
      createSourceAdapter: (allowance, mode) =>
        createGitHubSourceAdapter({
          apiBaseUrl,
          rawBaseUrl,
          request,
          session,
          allowance,
          mode,
          branchCache,
        }),
    };
  };
}

function createGitHubSourceAdapter({
  apiBaseUrl = defaultApiBaseUrl,
  rawBaseUrl = defaultRawBaseUrl,
  request,
  session,
  allowance,
  mode,
  branchCache,
}: Pick<GitHubSourceAdapterOptions, "apiBaseUrl" | "rawBaseUrl"> & {
  request: GitHubFetch;
  session: GitHubSession;
  allowance: GitHubRequestAllowance;
  mode: "check" | "manual";
  branchCache: BranchCache;
}): SourceAdapter {
  const access = session.openAccess();
  const { canConnect } = session;
  const client = createGitHubClient({
    apiBaseUrl,
    request,
    access,
    canConnect,
    allowance,
    mode,
  });
  const repositories = createGitHubRepositories({
    client,
    access,
    canConnect,
    cacheFor: branchCache,
    rawBaseUrl,
  });

  return {
    async account() {
      return (await access.login())?.toLowerCase() ?? "";
    },

    discoverSkills: createSkillDiscovery(repositories),

    async fetchPreviewedRevision(source, onFileDownloaded) {
      if (source.path !== "") {
        assertSafeSkillFilePath(source.path);
      }

      const { tree, truncated } = await repositories.getWholeTree(
        source.repository,
        source.treeSha
      );

      if (truncated) {
        throw new Error(
          `There are too many files in ${describeSourceLocation(source)} for Loadout to fetch as a single Skill.`
        );
      }

      const blobs = tree.filter((entry) => entry.type === "blob");
      let report = onFileDownloaded;

      for (const entry of blobs) {
        if (isSymlink(entry)) {
          throw new Error(symlinkMessage(entry.path));
        }

        assertSafeSkillFilePath(entry.path);
      }

      try {
        return await downloadInBatches(
          blobs,
          async (entry) => {
            const content = await repositories.downloadFile(source, entry);
            report?.(blobs.length);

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
        report = undefined;
      }
    },

    compareUrl({ repository, commitSha }, incoming) {
      return `https://github.com/${encodePath(repository)}/compare/${encodeURIComponent(commitSha)}...${encodeURIComponent(incoming)}`;
    },

    createUpdateCheck() {
      const branches = new Map<string, Promise<BranchSnapshot>>();

      return async ({ repository, branch, path, treeSha, commitSha }) => {
        const key = `${repository}/${branch}`;
        const pending =
          branches.get(key) ?? repositories.getBranch(repository, branch);
        branches.set(key, pending);
        const { commit, trees } = await pending;

        if (commit.sha === commitSha) {
          return;
        }

        const latest = await repositories.findFolderTreeSha(
          repository,
          commit.commit.tree.sha,
          path,
          trees
        );

        if (latest === treeSha) {
          return;
        }

        const entries = await repositories.listTree(repository, latest, trees);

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
