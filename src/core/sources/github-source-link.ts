import { skillEntryPoint } from "../skills/skill-folder";

export type GitHubSourceLinkTarget =
  | { kind: "tree" | "entry-point"; segments: string[] }
  | { kind: "unsupported-ref"; refKind: "commit" | "tag" };

export interface GitHubSourceLink {
  owner: string;
  repo: string;
  target?: GitHubSourceLinkTarget;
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

function parseLinkTarget(
  view: string,
  rest: string[]
): GitHubSourceLinkTarget | undefined {
  switch (view) {
    case "tree":
      return rest.length > 0 ? { kind: "tree", segments: rest } : undefined;
    case "blob":
      return rest.length > 1 && rest.at(-1) === skillEntryPoint
        ? { kind: "entry-point", segments: rest.slice(0, -1) }
        : undefined;
    case "commit":
      return rest.length === 1
        ? { kind: "unsupported-ref", refKind: "commit" }
        : undefined;
    case "releases":
      return rest[0] === "tag" && rest.length > 1
        ? { kind: "unsupported-ref", refKind: "tag" }
        : undefined;
    default:
      return undefined;
  }
}

function repositoryName(
  owner: string,
  repoSegment: string
): Omit<GitHubSourceLink, "target"> | undefined {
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
  const target = parseLinkTarget(view, rest);
  return target ? { ...name, target } : undefined;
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
