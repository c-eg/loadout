import { describeSourceLocation } from "../../shared/source-location";
import type { GitHubRequestAllowance } from "../library/github-allowance-file";
import { skillEntryPoint } from "../skills/folder-contents";
import { assertSafeSkillFilePath } from "../skills/skill-file-paths";
import { downloadInBatches } from "./download-batches";
import { createGitHubClient } from "./github-client";
import type { GitHubFetch } from "./github-device-flow";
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
} from "./github-request";
import {
  createGitHubSession,
  type GitHubSession,
  type GitHubSignInOptions,
} from "./github-session";
import { isSymlink, symlinkMessage } from "./skill-folder-index";
import { SourceUnavailableError, type SourceAdapter } from "./source-adapter";

export interface GitHubSourceAdapterOptions {
  apiBaseUrl?: string;
  rawBaseUrl?: string;
  signIn?: GitHubSignInOptions;
  request?: GitHubFetch;
}

const executableFileMode = "100755";

export function createGitHubConnection(
  options: GitHubSourceAdapterOptions = {}
) {
  // Endpoint overrides are for anonymous development fixtures only.
  const signIn =
    options.apiBaseUrl || options.rawBaseUrl ? undefined : options.signIn;
  const session = createGitHubSession(signIn, options.request);
  const branchCache = createBranchCache();

  return {
    gitHub: session.account,
    createSourceAdapter: (
      allowance: GitHubRequestAllowance,
      mode: "check" | "manual"
    ) =>
      createGitHubSourceAdapter(options, session, allowance, mode, branchCache),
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
  session: GitHubSession,
  allowance: GitHubRequestAllowance,
  mode: "check" | "manual",
  branchCache: BranchCache
): SourceAdapter {
  const client = createGitHubClient({
    apiBaseUrl,
    request,
    session,
    allowance,
    mode,
  });
  const repositories = createGitHubRepositories(
    client,
    session,
    branchCache,
    rawBaseUrl
  );

  return {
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
    },

    compareUrl({ repository, commitSha }, incoming) {
      return `https://github.com/${encodePath(repository)}/compare/${encodeURIComponent(commitSha)}...${encodeURIComponent(incoming)}`;
    },

    // Skills from one branch share a single look at it.
    createUpdateCheck() {
      const branches = new Map<string, Promise<BranchSnapshot>>();
      return async ({ repository, branch, path, treeSha, commitSha }) => {
        const key = `${repository}/${branch}`;
        const pending =
          branches.get(key) ?? repositories.getBranch(repository, branch);
        branches.set(key, pending);
        const { commit, trees } = await pending;
        if (commit.sha === commitSha) return;
        const latest = await repositories.findFolderTreeSha(
          repository,
          commit.commit.tree.sha,
          path,
          trees
        );
        if (latest === treeSha) return;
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
