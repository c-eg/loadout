export interface GitHubRepositoryName {
  owner: string;
  repo: string;
}

const gitHubHosts = new Set(["github.com", "www.github.com"]);
const webProtocols = new Set(["http:", "https:"]);
const urlSchemePattern = /^[a-z][a-z0-9+.-]*:\/\//i;
const schemelessGitHubUrlPattern = /^(www\.)?github\.com\//i;
const ownerPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const repoPattern = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const gitSuffixPattern = /\.git$/i;

function gitHubUrlPathSegments(input: string): string[] | undefined {
  const absoluteInput = urlSchemePattern.test(input)
    ? input
    : `https://${input}`;
  const url = URL.parse(absoluteInput);
  if (!url || !webProtocols.has(url.protocol) || !gitHubHosts.has(url.host)) {
    return undefined;
  }
  return url.pathname.split("/").filter(Boolean);
}

function pathSegmentsOf(input: string): string[] | undefined {
  const looksLikeUrl =
    urlSchemePattern.test(input) || schemelessGitHubUrlPattern.test(input);
  return looksLikeUrl
    ? gitHubUrlPathSegments(input)
    : input.split("/").filter(Boolean);
}

export function parseGitHubRepositoryInput(
  input: string
): GitHubRepositoryName | undefined {
  const segments = pathSegmentsOf(input.trim());
  if (segments?.length !== 2) {
    return undefined;
  }
  const [owner = "", repoSegment = ""] = segments;
  const repo = repoSegment.replace(gitSuffixPattern, "");
  return ownerPattern.test(owner) && repoPattern.test(repo)
    ? { owner, repo }
    : undefined;
}
