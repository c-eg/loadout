import { skillEntryPoint } from "../skills/skill-folder";

export interface GitHubLinkedLocation {
  ref: string;
  path: string;
}

export interface GitHubSourceLink {
  owner: string;
  repo: string;
  // Every way to split the linked ref from the folder path, shortest ref
  // first; absent when the link names only the repository.
  locations?: GitHubLinkedLocation[];
}

const gitHubHosts = new Set(["github.com", "www.github.com"]);
const webProtocols = new Set(["http:", "https:"]);
const urlSchemePattern = /^[a-z][a-z0-9+.-]*:\/\//i;
const schemelessGitHubUrlPattern = /^(www\.)?github\.com\//i;
const ownerPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const repoPattern = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const gitSuffixPattern = /\.git$/i;

function decodeSegments(segments: string[]): string[] | undefined {
  try {
    return segments.map(decodeURIComponent);
  } catch {
    return undefined;
  }
}

function gitHubUrlPathSegments(input: string): string[] | undefined {
  const absoluteInput = urlSchemePattern.test(input)
    ? input
    : `https://${input}`;
  const url = URL.parse(absoluteInput);
  if (!url || !webProtocols.has(url.protocol) || !gitHubHosts.has(url.host)) {
    return undefined;
  }
  return decodeSegments(url.pathname.split("/").filter(Boolean));
}

function splitsOfRefAndPath(segments: string[]): GitHubLinkedLocation[] {
  return segments.map((_, index) => ({
    ref: segments.slice(0, index + 1).join("/"),
    path: segments.slice(index + 1).join("/"),
  }));
}

function linkedLocations(
  view: string,
  rest: string[]
): GitHubLinkedLocation[] | undefined {
  switch (view) {
    case "tree":
      return rest.length > 0 ? splitsOfRefAndPath(rest) : undefined;
    case "blob":
      return rest.length > 1 && rest.at(-1) === skillEntryPoint
        ? splitsOfRefAndPath(rest.slice(0, -1))
        : undefined;
    case "commit":
      return rest.length === 1 ? splitsOfRefAndPath(rest) : undefined;
    case "releases":
      return rest[0] === "tag" && rest.length > 1
        ? [{ ref: rest.slice(1).join("/"), path: "" }]
        : undefined;
    default:
      return undefined;
  }
}

function repositoryName(
  owner: string,
  repoSegment: string
): Omit<GitHubSourceLink, "locations"> | undefined {
  const repo = repoSegment.replace(gitSuffixPattern, "");
  return ownerPattern.test(owner) && repoPattern.test(repo)
    ? { owner, repo }
    : undefined;
}

function parseGitHubUrl(input: string): GitHubSourceLink | undefined {
  const [owner = "", repoSegment = "", view, ...rest] =
    gitHubUrlPathSegments(input) ?? [];
  const name = repositoryName(owner, repoSegment);
  if (!name || view === undefined) {
    return name;
  }
  const locations = linkedLocations(view, rest);
  return locations ? { ...name, locations } : undefined;
}

function parseShorthand(input: string): GitHubSourceLink | undefined {
  const segments = input.split("/").filter(Boolean);
  const [owner = "", repoSegment = ""] = segments;
  return segments.length === 2 ? repositoryName(owner, repoSegment) : undefined;
}

export function parseGitHubSourceLink(
  input: string
): GitHubSourceLink | undefined {
  const trimmed = input.trim();
  const looksLikeUrl =
    urlSchemePattern.test(trimmed) || schemelessGitHubUrlPattern.test(trimmed);
  return looksLikeUrl ? parseGitHubUrl(trimmed) : parseShorthand(trimmed);
}
