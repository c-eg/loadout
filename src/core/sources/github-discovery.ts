import { messageOf } from "../../shared/error-message";
import { describeSourceLocation } from "../../shared/source-location";
import { GitHubSsoError, type LinkedSource, type SkillSource } from "../api";
import { skillEntryPoint } from "../skills/folder-contents";
import {
  isSafeSkillFilePath,
  unsafeSkillFilePathMessage,
} from "../skills/skill-file-paths";
import { inspectSkill, type InspectedSkill } from "../skills/skill-inspector";
import { GitHubConnectionError } from "./connected-account";
import { downloadInBatches } from "./download-batches";
import {
  joinPath,
  type GitHubRepositories,
  type RepositoryJson,
} from "./github-repositories";
import { GitHubConnectionChanged } from "./github-session";
import {
  parseGitHubSourceLink,
  type GitHubSourceLink,
} from "./github-source-link";
import {
  indexSkillFolders,
  isSymlink,
  symlinkMessage,
  type CandidateFolder,
} from "./skill-folder-index";
import type { SourceDiscovery } from "./source-adapter";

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

function requireLink(sourceInput: string): GitHubSourceLink {
  const link = parseGitHubSourceLink(sourceInput);

  if (!link) {
    throw new Error(
      "Enter a GitHub repository link, such as https://github.com/owner/repo, or its owner/repo shorthand."
    );
  }

  return link;
}

function isAboutAccess(error: unknown) {
  return (
    error instanceof GitHubConnectionError ||
    error instanceof GitHubConnectionChanged ||
    error instanceof GitHubSsoError
  );
}

export function createSkillDiscovery({
  getRepository,
  getBranch,
  getWholeTree,
  findFolderTreeSha,
  downloadFile,
}: GitHubRepositories) {
  async function resolveLink({ owner, repo, target }: GitHubSourceLink) {
    const refKind =
      target?.kind === "unsupported-ref" ? target.refKind : undefined;
    let repository: RepositoryJson;

    try {
      repository = await getRepository(`${owner}/${repo}`);
    } catch (error) {
      if (isAboutAccess(error) || !refKind) {
        throw error;
      }

      throw new Error(
        `Loadout only installs Skills from a repository's default branch, not from a specific ${refKind}. Paste a link to the repository or a folder on its default branch instead.`,
        { cause: error }
      );
    }

    const { full_name, html_url, default_branch } = repository;

    if (refKind) {
      throw new Error(
        `Loadout only installs Skills from ${full_name}'s default branch (${default_branch}), not from a specific ${refKind}. Paste a link to the repository or a folder on ${default_branch} instead.`
      );
    }

    const segments =
      target?.kind === "unsupported-ref" ? undefined : target?.segments;
    const linked: LinkedSource = {
      repository: full_name,
      url: html_url,
      path: scopedFolderOnDefaultBranch(repository, segments),
      branch: default_branch,
    };

    return linked;
  }

  async function inspectFolder(
    folder: CandidateFolder,
    source: Omit<SkillSource, "treeSha">,
    treeSha: string | undefined
  ): Promise<
    | { skill: InspectedSkill & { source: SkillSource }; problem?: undefined }
    | { skill?: undefined; problem: string }
  > {
    const { path } = source;

    if (path !== "" && !isSafeSkillFilePath(path)) {
      return { problem: unsafeSkillFilePathMessage(path) };
    }

    const symlink = folder.blobs.find(isSymlink);

    if (symlink) {
      return { problem: symlinkMessage(symlink.path) };
    }

    const entryPointFile = folder.blobs.find(
      (entry) => entry.path === skillEntryPoint
    );

    if (treeSha === undefined || !entryPointFile) {
      return {
        problem: `GitHub didn't list the ${path} folder of ${source.repository}. Try again later.`,
      };
    }

    const found: SkillSource = { ...source, treeSha };
    let entryPoint: Uint8Array;

    try {
      entryPoint = await downloadFile(found, entryPointFile);
    } catch (error) {
      if (isAboutAccess(error)) {
        throw error;
      }

      return { problem: messageOf(error) };
    }

    const inspection = inspectSkill(
      folder.blobs.map((entry) => entry.path),
      entryPoint
    );

    return inspection.valid
      ? { skill: { ...inspection.skill, source: found } }
      : { problem: inspection.problem };
  }

  return async function discoverSkills(
    sourceInput: string
  ): Promise<SourceDiscovery> {
    const link = requireLink(sourceInput);
    const linked = await resolveLink(link);
    const { commit } = await getBranch(linked.repository, linked.branch);
    const scopeTreeSha = await findFolderTreeSha(
      linked.repository,
      commit.commit.tree.sha,
      linked.path
    );
    const { tree, truncated } = await getWholeTree(
      linked.repository,
      scopeTreeSha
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

    const exact = link.target?.kind === "entry-point";
    const discovery: SourceDiscovery = {
      ...linked,
      wholeRepository: linked.path === "" && !exact,
      skills: [],
      rejectedFolders: [],
    };
    const queue = indexSkillFolders(tree, exact);
    await downloadInBatches(queue, async (folder) => {
      const path = joinPath(linked.path, folder.path);
      const { skill, problem } = await inspectFolder(
        folder,
        { ...linked, path, commitSha: commit.sha },
        folderTreeShas.get(folder.path)
      );

      if (skill) {
        discovery.skills.push(skill);

        return;
      }

      // There can still be Skills further down.
      discovery.rejectedFolders.push({ path, problem });
      queue.push(...folder.children);
    });
    discovery.skills.sort((a, b) => (a.source.path < b.source.path ? -1 : 1));
    discovery.rejectedFolders.sort((a, b) => (a.path < b.path ? -1 : 1));

    return discovery;
  };
}
